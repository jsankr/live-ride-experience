import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand } from '../public/js/voice.js';

test('voice: spoken phrases map to screens and controls', () => {
  const cases = {
    'show me the camera': 'view:camera', 'Dashcam': 'view:camera', 'open recordings': 'view:camera',
    'live': 'view:live', 'go to dashboard': 'view:live', 'report': 'view:report', 'Reports please': 'view:report',
    'history': 'view:history', 'settings': 'view:setup', 'set up': 'view:setup',
    'start the ride': 'start ride', 'stop ride': 'stop ride', 'end the recording': 'stop ride',
    'full screen': 'full screen', 'fullscreen': 'full screen', 'exit full screen': 'exit full screen',
    'camera on': 'camera on', 'stop the camera': 'camera off', 'dashcam off': 'dashcam off', 'dash cam on': 'dashcam on',
  };
  for (const [said, want] of Object.entries(cases)) assert.equal(parseCommand(said), want, said);
  assert.equal(parseCommand('how far is the petrol bunk'), null, 'chatter is ignored');
  assert.equal(parseCommand(''), null);
});

test('voice: with the wake word on, only "RideLens …" phrases count', () => {
  assert.equal(parseCommand('report', { requireWake: true }), null);
  assert.equal(parseCommand('RideLens report', { requireWake: true }), 'view:report');
  assert.equal(parseCommand('ride lens, start ride', { requireWake: true }), 'start ride');
  assert.equal(parseCommand('RideLens start camera', { requireWake: true }), 'camera on');
  assert.equal(parseCommand('RideLens start camera'), 'camera on', 'wake word is fine when not required');
  assert.equal(parseCommand('Ride Lens open camera'), 'full screen');
});

test('voice: "go to office" asks for a trip to a saved place by name', () => {
  assert.equal(parseCommand('go to office'), 'place:office');
  assert.equal(parseCommand('RideLens take me to MG Road', { requireWake: true }), 'place:mg road');
  assert.equal(parseCommand('navigate to my home'), 'place:home');
});

import { placeFromSpeech } from '../public/js/voice.js';
test('a spoken destination loses the "take me to" around it', () => {
  assert.equal(placeFromSpeech('take me to Phoenix Marketcity'), 'Phoenix Marketcity');
  assert.equal(placeFromSpeech('RideLens navigate to the Apollo Hospital.'), 'Apollo Hospital');
  assert.equal(placeFromSpeech('please go to Anna Nagar'), 'Anna Nagar');
  assert.equal(placeFromSpeech('Besant Nagar beach'), 'Besant Nagar beach');
});

test('camera music accepts explicit voice controls and respects the wake-word setting', () => {
  const commands = {
    'play music': 'play', 'pause music': 'pause', 'stop music': 'stop', rewind: 'back',
    'fast forward': 'forward', 'volume up': 'louder', 'volume down': 'quieter',
  };
  for (const [phrase, action] of Object.entries(commands)) {
    assert.equal(parseCommand(phrase), `music:${action}`);
    assert.equal(parseCommand(phrase, { requireWake: true }), null);
    assert.equal(parseCommand(`RideLens, ${phrase}`, { requireWake: true }), `music:${action}`);
  }
  assert.equal(parseCommand('we should play music later'), null);
  assert.equal(parseCommand('go to music'), 'place:music');
});
