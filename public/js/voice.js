// Hands-free voice commands ("camera", "live", "report", "history", "start ride"…).
// Uses the browser's speech recognition: Chrome on Android, and Safari on iPhone (Siri
// dictation must be on: Settings → General → Keyboard → Enable Dictation). Recognition
// stops by itself after silence or a few minutes, so the listener restarts it.

// Spoken phrase → command. Order matters: longer, more specific phrases first.
const COMMANDS = [
  ['start ride', /\b(start|begin)( the)? (ride|riding|recording)\b/],
  ['stop ride', /\b(stop|end|finish)( the)? (ride|riding|recording)\b/],
  ['exit full screen', /\b(exit|close|leave)( the)? (full ?screen|camera view)\b/],
  ['full screen', /\b(full ?screen|camera view|show camera|open camera)\b/],
  ['dashcam off', /\bdash ?cam(era)? off\b|\bstop( the)? dash ?cam/],
  ['dashcam on', /\bdash ?cam(era)? on\b|\bstart( the)? dash ?cam/],
  ['camera off', /\b(camera|cam) off\b|\bstop( the)? camera\b/],
  ['camera on', /\b(camera|cam) on\b|\bstart( the)? camera\b/],
  ['view:camera', /\b(dash ?cam(era)?|camera|recordings?|videos?|clips?)\b/],
  ['view:report', /\b(reports?|summary|analysis)\b/],
  ['view:history', /\b(history|rides|past rides|hazards?)\b/],
  ['view:setup', /\b(setup|set up|settings)\b/],
  ['view:live', /\b(live|dashboard|cockpit|speed)\b/], // not "home": that is usually a saved place
];

const MUSIC_COMMANDS = [
  ['play', /^(?:play|resume|start) (?:the )?music$/],
  ['pause', /^pause (?:the )?music$/],
  ['stop', /^stop (?:the )?music$/],
  ['back', /^(?:rewind|skip back)(?: (?:the )?(?:music|track))?$/],
  ['forward', /^(?:fast forward|skip forward|forward)(?: (?:the )?(?:music|track))?$/],
  ['louder', /^(?:volume up|turn (?:the )?(?:music|volume) up)$/],
  ['quieter', /^(?:volume down|turn (?:the )?(?:music|volume) down)$/],
];

// Optional wake word: with requireWake, only phrases containing "ride lens"/"ridelens" count,
// so talk with a pillion or a phone call doesn't switch screens.
export function parseCommand(transcript, { requireWake = false } = {}) {
  let t = String(transcript || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const wake = /\b(ride ?lens|ride lands|right lens)\b/;
  if (requireWake) { if (!wake.test(t)) return null; t = t.replace(wake, ' ').trim(); }
  const music = MUSIC_COMMANDS.find(([, re]) => re.test(t.replace(wake, '').trim()));
  if (music) return `music:${music[0]}`;
  // "go to office", "take me to MG Road": a trip to a saved or recent destination by name
  const dest = t.match(/\b(?:go|take me|navigate|ride|trip|head|drive) to (?:the |my )?([a-z0-9][a-z0-9 ]*)$/);
  if (dest) {
    const screen = COMMANDS.find(([, re]) => re.test(dest[1]));
    return screen ? screen[0] : `place:${dest[1].trim()}`; // "go to history" is a screen, "go to office" a place
  }
  for (const [cmd, re] of COMMANDS) if (re.test(t)) return cmd;
  return null;
}

export const voiceSupported = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

// Starts listening; returns stop(). onCommand(cmd, transcript); onState({listening, error})
export function startVoice({ onCommand, onState, onHeard, requireWake = false, lang = 'en-IN' }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { onState?.({ listening: false, error: 'Voice commands are not available in this browser' }); return () => {}; }
  let stopped = false, rec = null, last = { cmd: null, t: 0 }, fails = 0, listening = false;
  const begin = () => {
    if (stopped || document.hidden) { rec = null; return; }
    rec = new SR();
    rec.lang = lang; rec.continuous = true; rec.interimResults = false; rec.maxAlternatives = 3;
    rec.onstart = () => { fails = 0; listening = true; onState?.({ listening: true }); };
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (!e.results[i].isFinal) continue;
        let matched = false;
        for (const alt of e.results[i]) {
          const cmd = parseCommand(alt.transcript, { requireWake });
          if (!cmd) continue;
          if (cmd === last.cmd && !cmd.startsWith('music:') && Date.now() - last.t < 2500) break; // same phrase reported twice
          last = { cmd, t: Date.now() };
          matched = true;
          onCommand(cmd, alt.transcript);
          break;
        }
        // tell the rider what was heard even when it wasn't a command, so a misheard word is visible
        if (!matched) onHeard?.(e.results[i][0]?.transcript || '');
      }
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { stopped = true; onState?.({ listening: false, error: 'Microphone or speech recognition permission was refused' }); }
      else if (e.error !== 'no-speech' && e.error !== 'aborted') fails++;
    };
    rec.onend = () => {
      listening = false;
      onState?.({ listening: false });
      if (!stopped) setTimeout(begin, Math.min(10000, 300 * 2 ** fails)); // keep listening; back off on repeated errors
    };
    try { rec.start(); } catch { setTimeout(begin, 1000); }
  };
  const onVis = () => { if (!document.hidden && !stopped && !rec) begin(); };
  document.addEventListener('visibilitychange', onVis);
  begin();
  // iPhone Safari may refuse to restart without a tap: any tap restarts a stopped listener
  const onTap = () => { if (!stopped && !listening) { try { rec?.abort(); } catch {} begin(); } };
  document.addEventListener('pointerdown', onTap);
  return () => { stopped = true; document.removeEventListener('pointerdown', onTap); document.removeEventListener('visibilitychange', onVis); try { rec?.abort(); } catch {} onState?.({ listening: false }); };
}

// One dictation (a destination): resolves with what was said, best guess first.
// onPartial gets the words as they are recognised, so the box fills while you speak.
export function listenOnce({ lang = 'en-IN', onPartial, timeoutMs = 12000 } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return Promise.reject(new Error('This browser has no speech recognition'));
  return new Promise((resolve, reject) => {
    const rec = new SR();
    rec.lang = lang; rec.continuous = false; rec.interimResults = true; rec.maxAlternatives = 3;
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { rec.abort(); } catch {} fn(v); };
    const timer = setTimeout(() => finish(reject, new Error('Didn’t hear a place. Tap the mic and say it again.')), timeoutMs);
    rec.onresult = (e) => {
      const r = e.results[e.results.length - 1];
      if (!r.isFinal) { onPartial?.(r[0].transcript); return; }
      finish(resolve, [...r].map((a) => a.transcript.trim()).filter(Boolean));
    };
    rec.onerror = (e) => finish(reject, new Error(e.error === 'not-allowed' || e.error === 'service-not-allowed'
      ? 'Microphone permission was refused: allow it for this site in the browser settings'
      : e.error === 'no-speech' ? 'Didn’t hear a place. Tap the mic and say it again.'
      : e.error === 'audio-capture' ? 'No microphone available (another app may be using it)'
      : e.error === 'network' ? 'Speech recognition needs an internet connection'
      : `Speech recognition: ${e.error}`));
    rec.onend = () => finish(reject, new Error('Didn’t hear a place. Tap the mic and say it again.'));
    try { rec.start(); } catch (err) { finish(reject, err); }
  });
}
// "take me to Phoenix mall" -> "Phoenix mall"
export const placeFromSpeech = (t) => String(t || '').replace(/^\s*(?:ride ?lens,?\s*)?(?:(?:please\s+)?(?:go|take me|navigate|ride|head|drive|directions?)\s+to\s+(?:the\s+)?)/i, '').replace(/[.?!]+$/, '').trim();
