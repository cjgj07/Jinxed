// ============================================================================
// audio.js — all sounds are synthesized with the Web Audio API. No files.
// The AudioContext is created lazily on the first user gesture (mobile
// autoplay policies forbid creating/resuming it before an interaction).
// ============================================================================

let ctx = null, master = null, muted = false;

export function initAudio() {
  // Call from any click/touch handler. Safe to call repeatedly.
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() { muted = !muted; return muted; }
export function isMuted() { return muted; }

function ready() { return ctx && !muted && ctx.state === 'running'; }

function tone(freq, dur, type = 'square', vol = 0.18, glideTo = 0, delay = 0) {
  if (!ready()) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, glideTo), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master);
  o.start(t); o.stop(t + dur + 0.02);
}

function noiseBurst(dur, vol = 0.3, cutoff = 800, delay = 0) {
  if (!ready()) return;
  const t = ctx.currentTime + delay;
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf;
  f.type = 'lowpass'; f.frequency.value = cutoff;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t);
}

export const sfx = {
  bump:      () => tone(180 + Math.random() * 60, 0.08, 'square', 0.12, 120),
  yeet:      () => tone(300, 0.45, 'sine', 0.25, 1400),            // slide whistle up
  boom:      () => { noiseBurst(0.6, 0.5, 350); tone(65, 0.6, 'sine', 0.5, 35); },
  bwomp:     () => tone(220, 0.4, 'sawtooth', 0.25, 60),           // death
  ignite:    () => noiseBurst(0.45, 0.2, 2200),                    // crackle-ish
  coin:      () => { tone(990, 0.09, 'square', 0.16); tone(1320, 0.18, 'square', 0.16, 0, 0.08); },
  bigcoin:   () => { [660, 880, 1100, 1320].forEach((f, i) => tone(f, 0.12, 'square', 0.16, 0, i * 0.07)); },
  beep:      () => tone(1050, 0.07, 'square', 0.14),               // bomb beep
  ratchet:   () => tone(820 + Math.random() * 200, 0.04, 'square', 0.10),
  pop:       () => tone(420, 0.1, 'square', 0.18, 760),
  cluck:     () => { tone(720, 0.08, 'triangle', 0.2, 950); tone(540, 0.1, 'triangle', 0.16, 380, 0.09); },
  pass:      () => tone(500, 0.08, 'square', 0.15, 800),
  fanfare:   () => [523, 659, 784].forEach((f, i) => tone(f, 0.22, 'square', 0.2, 0, i * 0.14)),
  victory:   () => [392, 523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.3, 'square', 0.18, 0, i * 0.13)),
  curse:     () => { tone(180, 0.5, 'sawtooth', 0.22, 90); noiseBurst(0.3, 0.12, 600); },
  whisper:   () => tone(140, 0.6, 'sine', 0.12, 70),               // secret/hidden toast
  go:        () => tone(880, 0.35, 'square', 0.22),
  tick:      () => tone(600, 0.1, 'square', 0.16),
  // -------------------------------------------------------- v2 additions ---
  snore:     () => { tone(160, 0.45, 'sawtooth', 0.16, 90); tone(220, 0.3, 'sine', 0.1, 320, 0.5); },
  hum:       () => tone(95, 0.35, 'square', 0.05, 88),               // roomba motor
  portal:    () => { noiseBurst(0.25, 0.15, 3000); tone(300, 0.35, 'sine', 0.18, 1500); },
  anvilwarn: () => tone(1800, 1.3, 'sine', 0.12, 500),               // incoming whistle…
  anvil:     () => { noiseBurst(0.4, 0.45, 900); tone(180, 0.5, 'square', 0.4, 60); tone(187, 0.5, 'square', 0.3, 55); }, // …CLANG
  chaching:  () => { tone(880, 0.08, 'square', 0.18); tone(1175, 0.22, 'square', 0.18, 0, 0.09); noiseBurst(0.06, 0.08, 5000, 0.02); },
  drumroll:  () => { for (let i = 0; i < 14; i++) noiseBurst(0.05, 0.12, 1200, i * 0.06); },
  groan:     () => tone(130, 0.7, 'sawtooth', 0.16, 80),             // zombie ambience
  gust:      () => noiseBurst(0.7, 0.12, 700),
  twang:     () => tone(440, 0.4, 'sawtooth', 0.2, 110),             // soulbound rope snaps
  alarm:     () => { tone(740, 0.14, 'square', 0.2); tone(988, 0.18, 'square', 0.2, 0, 0.15); }, // SIMON command
  buzz:      () => tone(140, 0.3, 'square', 0.22, 90),               // SIMON fail
  sat:       () => tone(520, 0.12, 'triangle', 0.2, 700),            // chair claimed
};

// ---------------------------------------------------------------------------
// v2 music loops — tiny step sequencer, all procedural. setMusic(null) stops
// ABRUPTLY (that's the Musical Chairs joke: silence mid-Discord-sentence).
// ---------------------------------------------------------------------------
const TUNES = {
  benny: {  // fast, silly, relentless — the chase must go on
    step: 95, dur: 0.1, vol: 0.07,
    melody: [523, 587, 659, 698, 659, 587, 523, 440, 466, 523, 587, 659, 587, 523, 466, 392,
             523, 659, 784, 659, 698, 587, 659, 523, 587, 466, 523, 440, 392, 440, 466, 494],
    bass:   [262, 0, 196, 0, 262, 0, 196, 0, 233, 0, 175, 0, 233, 0, 175, 0],
  },
  chairs: { // cheerful circus oom-pah, professionally interruptible
    step: 130, dur: 0.13, vol: 0.08,
    melody: [659, 0, 784, 659, 0, 523, 0, 0, 587, 0, 698, 587, 0, 494, 0, 0,
             659, 0, 784, 880, 0, 784, 659, 0, 587, 523, 587, 659, 0, 523, 0, 0],
    bass:   [262, 0, 330, 0, 262, 0, 330, 0, 247, 0, 294, 0, 247, 0, 294, 0],
  },
};
let musicTimer = null, musicName = null, musicStep = 0;
export function setMusic(name) {
  if (name === musicName) return;
  if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  musicName = name;
  musicStep = 0;
  const tune = name && TUNES[name];
  if (!tune) return;
  musicTimer = setInterval(() => {
    if (!ready()) return;
    const m = tune.melody[musicStep % tune.melody.length];
    const b = tune.bass[musicStep % tune.bass.length];
    if (m) tone(m, tune.dur, 'square', tune.vol);
    if (b) tone(b, tune.dur * 1.4, 'triangle', tune.vol * 1.2);
    musicStep++;
  }, tune.step);
}
