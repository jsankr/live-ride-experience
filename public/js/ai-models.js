// On-device AI models for wrong-side evidence, run with ONNX Runtime Web (WebAssembly).
// They run only on the few photos saved for each detection, never continuously, so
// they add no heat while riding.
//
//  * Number-plate detector: YOLOv9-t 384 from ankandrew/open-image-models (MIT licence),
//    mirror huggingface.co/wide-video/open-image-models-v0.5.1. Output [N, 7] =
//    [batch, x1, y1, x2, y2, class, score] in the 384x384 letterboxed input.
//  * Plate text recogniser: PP-OCR English text-line recogniser (PaddleOCR, Apache-2.0),
//    ONNX export from huggingface.co/monkt/paddleocr-onnx (languages/english/rec.onnx).
//    Input [1, 3, 48, W] RGB scaled to -1..1; output [1, T, classes] CTC over the dictionary
//    in plate-rec-en-dict.txt (index 0 = blank, last = space). Tesseract, which the app used
//    before, read nothing from sharp Indian plates (tested on 27 Nov ride frames); this reads
//    them, with the plate grammar in reports.js fixing B/8 and D/0 confusions.
//  * Helmet classifier: EfficientNet-B0 "helmet_v5" from huggingface.co/vivekvar/helmet-v5
//    (Apache-2.0), trained on Indian traffic-camera rider crops. Input 224x224 RGB with
//    ImageNet normalisation; logits [helmet, no_helmet]. Its validation accuracy was 81 %
//    on traffic-camera views, so every result is shown as a suggestion with its probability.
//
// Files live in ./models/ next to the app; the runtime comes from jsDelivr.

const ORT_VERSION = '1.20.1';
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const MODEL_DIR = new URL('../models/', import.meta.url);

let ortPromise;
function loadOrt() {
  ortPromise ??= new Promise((resolve, reject) => {
    if (window.ort) { resolve(window.ort); return; }
    const s = document.createElement('script');
    const timer = setTimeout(() => { s.remove(); reject(new Error('AI runtime timed out')); }, 20000);
    s.src = `${ORT_BASE}ort.wasm.min.js`;
    s.onload = () => {
      clearTimeout(timer);
      const ort = window.ort;
      ort.env.wasm.wasmPaths = ORT_BASE;
      ort.env.wasm.numThreads = 1; // no cross-origin isolation on GitHub Pages; also keeps the phone cooler
      resolve(ort);
    };
    s.onerror = () => { clearTimeout(timer); s.remove(); reject(new Error('AI runtime unavailable (offline?)')); };
    document.head.append(s);
  }).catch((e) => { ortPromise = null; throw e; });
  return ortPromise;
}

const sessions = {};
async function session(name, file, externalData) {
  sessions[name] ??= (async () => {
    const ort = await loadOrt();
    const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    if (externalData) opts.externalData = [{ path: externalData, data: new URL(externalData, MODEL_DIR).href }];
    return ort.InferenceSession.create(new URL(file, MODEL_DIR).href, opts);
  })().catch((e) => { sessions[name] = null; throw e; });
  return sessions[name];
}

function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// [x, y, w, h] of `image` drawn into a size x size square with grey padding (letterbox)
function letterbox(image, box, size) {
  const [x, y, w, h] = box;
  const k = size / Math.max(w, h);
  const dw = w * k, dh = h * k, ox = (size - dw) / 2, oy = (size - dh) / 2;
  const c = canvasOf(size, size), g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = 'rgb(114,114,114)'; g.fillRect(0, 0, size, size);
  g.drawImage(image, x, y, w, h, ox, oy, dw, dh);
  return { canvas: c, k, ox, oy };
}

function toTensor(ort, canvas, size, mean = null, std = null) {
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, size, size);
  const n = size * size, f = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      const v = data[i * 4 + c] / 255;
      f[c * n + i] = mean ? (v - mean[c]) / std[c] : v;
    }
  }
  return new ort.Tensor('float32', f, [1, 3, size, size]);
}

const clampBox = (image, [x, y, w, h]) => {
  const x0 = Math.max(0, x), y0 = Math.max(0, y);
  return [x0, y0, Math.max(1, Math.min(image.width, x + w) - x0), Math.max(1, Math.min(image.height, y + h) - y0)];
};

// Number plates inside `region` (default: whole image). Returns boxes in image pixels, best first.
export async function detectPlates(image, region = [0, 0, image.width, image.height], minScore = 0.35) {
  const ort = await loadOrt();
  const s = await session('plate', 'plate-yolov9t-384.onnx');
  const box = clampBox(image, region);
  const { canvas, k, ox, oy } = letterbox(image, box, 384);
  const out = (await s.run({ [s.inputNames[0]]: toTensor(ort, canvas, 384) }))[s.outputNames[0]];
  const rows = out.dims[0], cols = out.dims[1] || 7, d = out.data, plates = [];
  for (let r = 0; r < rows; r++) {
    const [, x1, y1, x2, y2, , score] = Array.from(d.subarray(r * cols, r * cols + 7));
    if (score < minScore) continue;
    plates.push({ score, box: [box[0] + (x1 - ox) / k, box[1] + (y1 - oy) / k, (x2 - x1) / k, (y2 - y1) / k] });
  }
  return plates.sort((a, b) => b.score - a.score);
}

// Helmet on a rider's head crop: { pNoHelmet, label }
export async function classifyHelmet(image, headBox) {
  const ort = await loadOrt();
  const s = await session('helmet', 'helmet_v5.onnx', 'helmet_v5.onnx.data');
  const [x, y, w, h] = clampBox(image, headBox);
  const c = canvasOf(224, 224);
  c.getContext('2d', { willReadFrequently: true }).drawImage(image, x, y, w, h, 0, 0, 224, 224);
  const out = (await s.run({ [s.inputNames[0]]: toTensor(ort, c, 224, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) }))[s.outputNames[0]];
  const [a, b] = out.data;
  const m = Math.max(a, b), ea = Math.exp(a - m), eb = Math.exp(b - m);
  const pNoHelmet = eb / (ea + eb);
  return { pNoHelmet: +pNoHelmet.toFixed(2), label: pNoHelmet >= 0.5 ? 'no_helmet' : 'helmet' };
}

// Combine several frames' helmet scores into one verdict a person can act on.
export function helmetVerdict(scores) {
  if (!scores.length) return { verdict: 'not seen', p: null, frames: 0 };
  const p = scores.reduce((s, x) => s + x.pNoHelmet, 0) / scores.length;
  const verdict = p >= 0.7 ? 'no helmet' : p <= 0.3 ? 'helmet' : 'unclear';
  return { verdict, p: +p.toFixed(2), frames: scores.length };
}

// The rider's head: top of the person box, squared up and padded a little.
export function headBox([x, y, w, h]) {
  const side = Math.max(w * 0.75, h * 0.28);
  return [x + w / 2 - side / 2, y - side * 0.08, side, side];
}

export async function warmUp() { await Promise.all([session('plate', 'plate-yolov9t-384.onnx'), session('platerec', 'plate-rec-en.onnx'), plateDict(), session('helmet', 'helmet_v5.onnx', 'helmet_v5.onnx.data')]); }

// ---- number-plate text ----
let recDict = null;
async function plateDict() {
  recDict ??= fetch(new URL('plate-rec-en-dict.txt', MODEL_DIR)).then((r) => r.text()).then((t) => {
    const lines = t.replace(/\r/g, '').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    return ['', ...lines, ' '];
  }).catch((e) => { recDict = null; throw e; });
  return recDict;
}
// CTC greedy decode of [T, C] scores: { text, confidence 0..1 }
export function ctcDecode(scores, T, C, dict) {
  let prev = 0, text = '', sum = 0, n = 0;
  for (let t = 0; t < T; t++) {
    let best = 0, bv = -Infinity;
    for (let c = 0; c < C; c++) { const v = scores[t * C + c]; if (v > bv) { bv = v; best = c; } }
    if (best !== 0 && best !== prev) { text += dict[best] ?? ''; sum += bv; n++; }
    prev = best;
  }
  return { text, confidence: n ? sum / n : 0 };
}
// Linear contrast stretch on brightness (2nd-98th percentile to full range), same mapping for
// all three channels: hazy, back-lit or dusty plates come out with dark characters on a light
// ground, which the text model reads far more reliably. Pure, on an RGBA array in place.
export function stretchContrast(data) {
  const n = data.length / 4, lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  const s = Float32Array.from(lum).sort();
  const lo = s[Math.floor(n * 0.02)], hi = s[Math.floor(n * 0.98)];
  if (hi - lo < 8) return data;
  const k = 255 / (hi - lo);
  for (let i = 0; i < n * 4; i++) if (i % 4 !== 3) data[i] = Math.max(0, Math.min(255, (data[i] - lo) * k));
  return data;
}
async function recogniseLine(image, [x, y, w, h], stretch = 2, enhance = false) {
  const ort = await loadOrt();
  const s = await session('platerec', 'plate-rec-en.onnx');
  const dict = await plateDict();
  // Stretched 2x sideways: a plate 100 px wide otherwise gives the model ~17 time steps for
  // 10 characters and repeated ones merge (TN19BD9993 read as TN1980993); stretched, it
  // read the same plate correctly in every variant tried.
  const H = 48, W = Math.max(16, Math.min(640, Math.round((w * H * stretch) / Math.max(1, h))));
  const c = canvasOf(W, H), g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, x, y, w, h, 0, 0, W, H);
  const { data } = g.getImageData(0, 0, W, H), n = W * H, f = new Float32Array(3 * n);
  if (enhance) stretchContrast(data);
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) f[k * n + i] = (data[i * 4 + k] / 255 - 0.5) / 0.5;
  const out = (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, H, W]) }))[s.outputNames[0]];
  const [, T, C] = out.dims;
  // the model ends in softmax; if a build gives logits, the argmax is the same
  return ctcDecode(out.data, T, C, dict);
}
// Text on a detected plate box (image pixels). Square-ish boxes are two-line plates (most
// two-wheelers): each half is read and joined. Returns candidate texts, best first.
export async function readPlateText(image, box) {
  const [x, y, w, h] = clampBox(image, box);
  const reads = [];
  for (const m of [0, 0.04]) { // tight, and with a little margin
    const b = clampBox(image, [x - w * m, y - h * m, w * (1 + 2 * m), h * (1 + 2 * m)]);
    for (const stretch of [2, 1.5]) reads.push(await recogniseLine(image, b, stretch));
    if (m) reads.push(await recogniseLine(image, b, 2, true)); // contrast-stretched
    if (w / h < 2.4) { // two-line plate
      const top = await recogniseLine(image, [b[0], b[1], b[2], b[3] * 0.52]);
      const bottom = await recogniseLine(image, [b[0], b[1] + b[3] * 0.48, b[2], b[3] * 0.52]);
      reads.push({ text: `${top.text} ${bottom.text}`, confidence: Math.min(top.confidence, bottom.confidence) });
    }
  }
  return reads.sort((a, b) => b.confidence - a.confidence);
}

// Megvii's official YOLOX-Nano 416 export has raw box offsets and COCO probabilities.
// The reference preprocessing uses 0–255 BGR pixels with padding at the bottom/right.
const VEHICLE_INPUT = 416;
const YOLOX_CLASSES = ['person', 'bicycle', 'car', 'motorcycle', null, 'bus', null, 'truck'];
const YOLOX_GRID = [8, 16, 32].flatMap((stride) => {
  const side = VEHICLE_INPUT / stride;
  return Array.from({ length: side ** 2 }, (_, i) => [i % side, Math.floor(i / side), stride]);
});

export function decodeVehicleDetections({ data, dims }, width, height, scale, limit, minScore) {
  const channels = 85;
  if (dims.length !== 3 || dims[0] !== 1 || dims[1] !== YOLOX_GRID.length || dims[2] !== channels) {
    throw new Error('Unexpected YOLOX detector output');
  }
  const candidates = [];
  YOLOX_GRID.forEach(([gx, gy, stride], i) => {
    const offset = i * channels;
    if (data[offset + 4] < minScore) return;
    let best = 0;
    for (let c = 1; c < 80; c++) if (data[offset + 5 + c] > data[offset + 5 + best]) best = c;
    const label = YOLOX_CLASSES[best], score = data[offset + 4] * data[offset + 5 + best];
    if (!label || score < minScore) return;
    const cx = (data[offset] + gx) * stride / scale, cy = (data[offset + 1] + gy) * stride / scale;
    const w = Math.exp(data[offset + 2]) * stride / scale, h = Math.exp(data[offset + 3]) * stride / scale;
    const x = Math.max(0, cx - w / 2), y = Math.max(0, cy - h / 2);
    const right = Math.min(width, cx + w / 2), bottom = Math.min(height, cy + h / 2);
    if (right > x && bottom > y) candidates.push({ class: label, score, bbox: [x, y, right - x, bottom - y] });
  });
  return nmsVehicleBoxes(candidates, limit);
}

function nmsVehicleBoxes(candidates, limit) {
  const kept = [];
  for (const det of candidates.sort((a, b) => b.score - a.score)) {
    const [x, y, w, h] = det.bbox;
    const duplicate = kept.some((other) => {
      if (other.class !== det.class) return false;
      const [ox, oy, ow, oh] = other.bbox;
      const inter = Math.max(0, Math.min(x + w, ox + ow) - Math.max(x, ox))
        * Math.max(0, Math.min(y + h, oy + oh) - Math.max(y, oy));
      return inter / (w * h + ow * oh - inter) > 0.45;
    });
    if (!duplicate) kept.push(det);
    if (kept.length >= limit) break;
  }
  return kept;
}

export async function loadWatchDetector() {
  const ort = await loadOrt();
  const model = await session('watchVehicles', 'yolox-nano-0.1.1rc0.onnx');
  const size = VEHICLE_INPUT, n = size ** 2;
  const ctx = canvasOf(size, size).getContext('2d', { willReadFrequently: true });
  return {
    async detect(image, limit = 20, minScore = 0.25) {
      const { width, height } = image;
      const scale = size / Math.max(width, height);
      ctx.fillStyle = 'rgb(114,114,114)'; ctx.fillRect(0, 0, size, size);
      ctx.drawImage(image, 0, 0, Math.floor(width * scale), Math.floor(height * scale));
      const { data } = ctx.getImageData(0, 0, size, size);
      const pixels = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        pixels[i] = data[i * 4 + 2]; pixels[n + i] = data[i * 4 + 1]; pixels[2 * n + i] = data[i * 4];
      }
      const tensor = new ort.Tensor('float32', pixels, [1, 3, size, size]);
      const result = await model.run({ [model.inputNames[0]]: tensor });
      return decodeVehicleDetections(result[model.outputNames[0]], width, height, scale, limit, minScore);
    },
  };
}
