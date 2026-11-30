import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeVehicleDetections } from '../public/js/ai-models.js';

test('YOLOX decoding maps COCO classes and boxes back to the source tile', () => {
  const channels = 85, cells = 3549;
  const data = new Float32Array(channels * cells);
  const row = (anchor, label, score) => {
    const start = anchor * channels;
    data.set([10 - anchor, 9, Math.log(4), Math.log(8), score], start);
    data[start + 5 + label] = 1;
  };
  row(0, 3, 0.9);
  row(1, 3, 0.8); // same bike, weaker anchor
  row(2, 0, 0.7); // overlapping person stays separate
  row(3, 15, 0.95); // unrelated COCO class
  const tensor = { data, dims: [1, cells, channels] };
  const detections = decodeVehicleDetections(tensor, 100, 100, 2, 20, 0.25);
  assert.deepEqual(detections.map((d) => d.class), ['motorcycle', 'person']);
  for (const [i, edge] of [32, 20, 16, 32].entries()) assert.ok(Math.abs(detections[0].bbox[i] - edge) < 1e-5);
  assert.equal(decodeVehicleDetections(tensor, 100, 100, 2, 1, 0.25).length, 1);
});
