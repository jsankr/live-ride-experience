// Over-the-limit alert: a two-way-radio style "push to talk" chirp (a short squelch burst, then
// two quick tones), followed by the spoken limit. The chirp is synthesized here, so there is no
// sound file and nothing copyrighted. Audio goes to whatever the phone plays through, which is
// the helmet headset (e.g. a Sena) when one is connected.

let ctx = null;
function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
// iOS and Chrome only start audio after a tap: unlock on the first one.
export function unlockSpeedAlertAudio() {
  const once = () => { audio(); window.removeEventListener('pointerdown', once, true); };
  window.addEventListener('pointerdown', once, true);
}

/** The chirp: ~0.3 s. Returns its length in seconds (0 when there is no audio). */
export function playRadioChirp(volume = 0.9) {
  const ac = audio(); if (!ac) return 0;
  const t0 = ac.currentTime + 0.02, out = ac.createGain();
  out.gain.value = volume; out.connect(ac.destination);
  // squelch: 45 ms of band-passed noise
  const n = Math.round(ac.sampleRate * 0.045), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const noise = ac.createBufferSource(); noise.buffer = buf;
  const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.8;
  const ng = ac.createGain(); ng.gain.value = 0.55;
  noise.connect(bp).connect(ng).connect(out); noise.start(t0);
  // the two tones of the roger beep
  const tone = (f, at, len) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'square'; o.frequency.value = f;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.28, at + 0.006);
    g.gain.setValueAtTime(0.28, at + len - 0.012); g.gain.linearRampToValueAtTime(0, at + len);
    o.connect(g).connect(out); o.start(at); o.stop(at + len + 0.01);
  };
  tone(1850, t0 + 0.06, 0.08);
  tone(1250, t0 + 0.15, 0.11);
  return 0.3;
}

/** Chirp, then "Speed limit 50" (or a custom phrase). */
export function speedLimitAlert(limitText, { say = true, estimated = false } = {}) {
  const len = playRadioChirp();
  if (!say || !('speechSynthesis' in window)) return;
  setTimeout(() => {
    try {
      const u = new SpeechSynthesisUtterance(`${estimated ? 'Likely limit' : 'Speed limit'} ${limitText}. Slow down.`);
      u.rate = 1.05; u.lang = navigator.language || 'en-IN';
      speechSynthesis.cancel(); speechSynthesis.speak(u);
    } catch { /* no voice */ }
  }, Math.round((len + 0.05) * 1000));
}
