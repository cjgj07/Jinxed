// ============================================================================
// input.js — keyboard (WASD + arrows) and a floating touch joystick.
// getDir() returns a normalized-ish {x, y} in [-1, 1]. The joystick output is
// quantized (16 directions, 3 magnitude steps) so finger micro-jitter doesn't
// turn into a stream of Firebase writes.
// ============================================================================
import { INPUT_DIRS } from './constants.js';

const keys = {};
let joyActive = false;
let joyOrigin = { x: 0, y: 0 };
let joyVec = { x: 0, y: 0 };
let joyEl = null, knobEl = null, zoneEl = null;

addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code.startsWith('Arrow')) e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

function keyboardDir() {
  let x = 0, y = 0;
  if (keys.KeyW || keys.ArrowUp) y -= 1;
  if (keys.KeyS || keys.ArrowDown) y += 1;
  if (keys.KeyA || keys.ArrowLeft) x -= 1;
  if (keys.KeyD || keys.ArrowRight) x += 1;
  const l = Math.hypot(x, y);
  if (l > 1) { x /= l; y /= l; }
  return { x, y };
}

// Quantize a free vector: angle to one of INPUT_DIRS, magnitude to {0, .5, 1}.
function quantize(v) {
  const l = Math.hypot(v.x, v.y);
  if (l < 0.15) return { x: 0, y: 0 };
  const step = (Math.PI * 2) / INPUT_DIRS;
  const a = Math.round(Math.atan2(v.y, v.x) / step) * step;
  const m = l > 0.7 ? 1 : 0.5;
  return { x: Math.cos(a) * m, y: Math.sin(a) * m };
}

export function getDir() {
  if (joyActive) return joyVec;
  return keyboardDir();
}

// ---------------------------------------------------------------------------
// Touch joystick: anchor wherever the finger lands on the lower half of the
// game screen, drag to steer, release to stop. Drawn as two translucent divs.
// ---------------------------------------------------------------------------
export function initJoystick(zone, base, knob) {
  zoneEl = zone; joyEl = base; knobEl = knob;
  const JOY_R = 60; // px radius of the on-screen stick

  zone.addEventListener('touchstart', e => {
    const t = e.changedTouches[0];
    if (t.clientY < innerHeight * 0.45) return; // lower half only
    e.preventDefault();
    joyActive = true;
    joyOrigin = { x: t.clientX, y: t.clientY };
    joyEl.style.display = 'block';
    joyEl.style.left = (t.clientX - JOY_R) + 'px';
    joyEl.style.top = (t.clientY - JOY_R) + 'px';
    moveKnob(0, 0);
  }, { passive: false });

  zone.addEventListener('touchmove', e => {
    if (!joyActive) return;
    e.preventDefault();
    const t = e.changedTouches[0];
    let dx = t.clientX - joyOrigin.x, dy = t.clientY - joyOrigin.y;
    const l = Math.hypot(dx, dy);
    if (l > JOY_R) { dx = dx / l * JOY_R; dy = dy / l * JOY_R; }
    moveKnob(dx, dy);
    joyVec = quantize({ x: dx / JOY_R, y: dy / JOY_R });
  }, { passive: false });

  const end = e => {
    if (!joyActive) return;
    e.preventDefault();
    joyActive = false;
    joyVec = { x: 0, y: 0 };
    joyEl.style.display = 'none';
  };
  zone.addEventListener('touchend', end, { passive: false });
  zone.addEventListener('touchcancel', end, { passive: false });

  function moveKnob(dx, dy) {
    knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
  }
}

export function isTouchDevice() {
  return matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
}
