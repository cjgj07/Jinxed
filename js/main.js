// ============================================================================
// main.js — bootstrap, auth, screen routing. Wires room.js events to the
// renderer, the input sender and (when we're host) the simulation.
// ============================================================================
import { firebaseConfig, configIsPlaceholder } from './firebase-config.js';
import * as C from './constants.js';
import * as net from './net.js';
import * as Room from './room.js';
import { HostSim } from './host-sim.js';
import { Renderer, startConfetti, stopConfetti } from './render.js';
import { getDir, initJoystick, isTouchDevice } from './input.js';
import { initAudio, toggleMute, sfx } from './audio.js';
import { CURSES } from './curses.js';
import { MINIGAMES } from './minigames.js';
import { MUTATORS } from './mutators.js';
import { HAZARDS } from './hazards.js';

const DEBUG = new URLSearchParams(location.search).get('debug') === '1';

const $ = id => document.getElementById(id);
const SCREENS = ['screen-setup', 'screen-home', 'screen-lobby', 'screen-game', 'screen-podium'];
function show(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  document.body.classList.toggle('in-game', id === 'screen-game');
  if (id !== 'screen-podium') stopConfetti();
}

let uid = null;
let sim = null;        // HostSim — only set while WE are the host
let renderer = null;
let unsubPrivate = null;
let podiumShown = false;

// ---------------------------------------------------------------- startup --
if (configIsPlaceholder()) {
  show('screen-setup');
} else {
  boot().catch(err => {
    show('screen-home');
    $('home-error').textContent = 'Firebase error: ' + (err && err.message || err);
  });
}

async function boot() {
  net.initFirebase(firebaseConfig);
  try {
    uid = await net.ensureAuth();
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (msg.includes('auth/configuration-not-found') || msg.includes('configuration-not-found')) {
      throw new Error('Anonymous Authentication is not enabled in your Firebase project. Go to Firebase Console → Authentication → Sign-in method → Anonymous → Enable.');
    }
    throw err;
  }
  net.sweepStaleRooms(); // opportunistic serverless GC of 2h-stale rooms

  $('nick').value = localStorage.getItem('jinxed-nick') || '';
  const urlCode = new URLSearchParams(location.search).get('room');
  if (urlCode) $('join-code').value = urlCode.toUpperCase().slice(0, 4);

  wireHome();
  wireLobby();
  wirePodium();
  wireEmoteWheel();
  wireRoomEvents();
  show('screen-home');
}

function nickname() {
  const n = $('nick').value.trim().slice(0, C.NAME_MAX);
  if (!n) throw new Error('Pick a name first!');
  localStorage.setItem('jinxed-nick', n);
  return n;
}

// -------------------------------------------------------------- home -------
function wireHome() {
  $('btn-create').onclick = async () => {
    initAudio();
    try {
      $('home-error').textContent = '';
      await Room.createRoom(uid, nickname());
      enterLobby();
    } catch (e) { $('home-error').textContent = e.message; }
  };
  $('btn-join').onclick = async () => {
    initAudio();
    try {
      $('home-error').textContent = '';
      await Room.joinRoom($('join-code').value, uid, nickname());
      routeByStatus();
    } catch (e) { $('home-error').textContent = e.message; }
  };
  $('join-code').addEventListener('input', e => {
    e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '');
  });
  $('btn-mute').onclick = () => {
    initAudio();
    $('btn-mute').textContent = toggleMute() ? '🔇' : '🔊';
  };
}

// -------------------------------------------------------------- lobby ------
function wireLobby() {
  $('btn-share').onclick = async () => {
    const url = `${location.origin}${location.pathname}?room=${Room.code()}`;
    try { await navigator.clipboard.writeText(url); $('btn-share').textContent = '✅ copied!'; }
    catch (e) { prompt('Copy this invite link:', url); }
    setTimeout(() => { $('btn-share').textContent = '📋 copy invite link'; }, 1800);
  };
  $('btn-leave').onclick = async () => {
    stopSim();
    stopRenderer();
    await Room.leaveRoom();
    show('screen-home');
  };
  $('btn-start').onclick = async () => {
    initAudio();
    const count = Object.values(Room.players()).filter(p => p.connected !== false).length;
    if (count < C.MIN_PLAYERS) return;
    await Room.setStatus('playing');
    startSim(null);
    enterGame();
  };
}

function enterLobby() {
  show('screen-lobby');
  $('lobby-code').textContent = Room.code();
  renderLobby();
}

function renderLobby() {
  const players = Room.players();
  const meta = Room.meta() || {};
  const rows = Object.entries(players)
    .sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0))
    .map(([id, p]) => `
      <div class="lobby-player ${p.connected === false ? 'off' : ''}">
        <span class="lobby-blob" style="background:${C.COLORS[p.colorIndex || 0]}"></span>
        <span>${escapeHtml(p.name || '?')}${id === uid ? ' (you)' : ''}</span>
        <span class="host-star">${id === meta.hostUid ? '⭐ host' : ''}</span>
      </div>`).join('');
  $('lobby-players').innerHTML = rows || '<p class="dim">nobody here yet…</p>';

  const count = Object.values(players).filter(p => p.connected !== false).length;
  const host = Room.isHost();
  $('btn-start').classList.toggle('hidden', !host);
  $('btn-start').disabled = count < C.MIN_PLAYERS;
  $('lobby-hint').textContent = host
    ? (count < C.MIN_PLAYERS ? `waiting for friends… (need ${C.MIN_PLAYERS}, have ${count})` : 'everyone in? hit start!')
    : 'waiting for the host to start…';
  buildSettingsPanel();
}

// ------------------------------------------------- lobby chaos settings ----
// Host-editable, stored in meta/settings, applied live by the host sim.
// Non-hosts see it read-only with a lock. Minimums (2 minigames, 3 curses)
// are enforced here AND defensively in host-sim.enabledIds().
function buildSettingsPanel() {
  const el = $('lobby-settings');
  if (!el) return;
  const host = Room.isHost();
  const s = (Room.meta() || {}).settings || {};
  const dis = host ? '' : 'disabled';
  const openStates = [...el.querySelectorAll('details')].map(d => d.open);

  const items = {
    offC: Object.values(CURSES).map(c => ({ id: c.cid, name: c.name, icon: c.icon })),
    offM: MINIGAMES.map(m => ({ id: m.id, name: m.name, icon: m.icon })),
    offMu: Object.values(MUTATORS).map(m => ({ id: m.mid, name: m.name, icon: m.icon })),
    offH: Object.values(HAZARDS).map(h => ({ id: h.hid, name: h.name, icon: '⚠️' })),
  };
  const mins = { offC: C.MIN_ENABLED_CURSES, offM: C.MIN_ENABLED_MINIGAMES, offMu: 0, offH: 0 };
  const labels = { offC: 'curses', offM: 'minigames', offMu: 'mutators', offH: 'hazards' };

  const checklist = (key) => {
    const off = s[key] || {};
    const onCount = items[key].filter(it => !off[it.id]).length;
    return `<details><summary>${labels[key]} (${onCount}/${items[key].length} on)</summary>
      <div class="chk-grid">` +
      items[key].map(it =>
        `<label class="chk"><input type="checkbox" data-key="${key}" data-id="${it.id}"
          ${off[it.id] ? '' : 'checked'} ${dis}> ${it.icon} ${it.name}</label>`).join('') +
      `</div></details>`;
  };

  el.innerHTML =
    `<div class="set-head">⚙ chaos settings${host ? '' : ' 🔒 (host only)'}</div>
     <div class="set-row"><span>curse rate</span>` +
    C.CHAOS_LEVELS.map(v =>
      `<button class="set-btn" data-chaos="${v}" ${dis} ${(s.chaos || 1) === v ? 'data-sel="1"' : ''}>×${v}</button>`).join('') +
    `</div>
     <div class="set-row"><span>rounds</span>` +
    C.MATCH_LENGTHS.map(v =>
      `<button class="set-btn" data-rounds="${v}" ${dis} ${(s.rounds || C.ROUNDS_PER_MATCH) === v ? 'data-sel="1"' : ''}>${v}</button>`).join('') +
    `</div>` +
    ['offC', 'offM', 'offMu', 'offH'].map(checklist).join('');

  [...el.querySelectorAll('details')].forEach((d, i) => { if (openStates[i]) d.open = true; });
  if (!host) return;

  for (const btn of el.querySelectorAll('[data-chaos]')) {
    btn.onclick = () => net.updateAt(Room.code(), 'meta/settings', { chaos: +btn.dataset.chaos });
  }
  for (const btn of el.querySelectorAll('[data-rounds]')) {
    btn.onclick = () => net.updateAt(Room.code(), 'meta/settings', { rounds: +btn.dataset.rounds });
  }
  for (const box of el.querySelectorAll('input[type=checkbox]')) {
    box.onchange = () => {
      const key = box.dataset.key, id = box.dataset.id;
      if (!box.checked) {
        const onLeft = [...el.querySelectorAll(`input[data-key="${key}"]`)].filter(b => b.checked).length;
        if (onLeft < mins[key]) { box.checked = true; sfx.buzz(); return; }  // enforce minimums
      }
      net.updateAt(Room.code(), `meta/settings/${key}`, { [id]: box.checked ? null : true });
    };
  }
}

// -------------------------------------------------------- EMOTE HORN -------
// Desktop: keys 1–4. Mobile: a button (clear of the joystick zone) opens a
// 4-emote wheel. Rate-limited client-side in net.sendEmote AND in the rules.
function fireEmote(idx) {
  if (!Room.code() || $('screen-game').classList.contains('hidden')) return;
  initAudio();
  net.sendEmote(Room.code(), uid, idx);
}
addEventListener('keydown', e => {
  if (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const idx = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
  if (idx >= 0) fireEmote(idx);
});

function wireEmoteWheel() {
  const wheel = $('emote-wheel');
  wheel.innerHTML = C.EMOTES.map((em, i) => `<button data-i="${i}">${em}</button>`).join('');
  $('btn-emote').onclick = () => wheel.classList.toggle('hidden');
  wheel.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    fireEmote(+b.dataset.i);
    wheel.classList.add('hidden');
  });
}

// ------------------------------------------------- debug panel (?debug=1) --
// Host-only chaos remote: force any curse / mutator / hazard / minigame,
// skip phases. Deliberately left in — it's how you QA comedy.
function buildDebugPanel() {
  const el = $('debug-panel');
  el.classList.remove('hidden');
  const opt = (arr, idKey) => arr.map(o => `<option value="${o[idKey]}">${o.name}</option>`).join('');
  el.innerHTML = `<b>🐞 host debug</b>
    <div><select id="dbg-curse">${opt(Object.values(CURSES), 'cid')}</select>
      <button id="dbg-curse-go">curse now</button></div>
    <div><select id="dbg-mut">${opt(Object.values(MUTATORS), 'mid')}</select>
      <button id="dbg-mut-go">next-rd mutator</button></div>
    <div><select id="dbg-haz">${opt(Object.values(HAZARDS), 'hid')}</select>
      <button id="dbg-haz-go">next-rd hazard</button></div>
    <div><select id="dbg-mg">${opt(MINIGAMES, 'id')}</select>
      <button id="dbg-mg-go">next minigame</button></div>
    <button id="dbg-skip">⏭ skip phase</button>`;
  $('dbg-curse-go').onclick = () => sim && sim.debugForceCurse(+$('dbg-curse').value);
  $('dbg-mut-go').onclick = () => sim && sim.debugNext('mut', +$('dbg-mut').value);
  $('dbg-haz-go').onclick = () => sim && sim.debugNext('haz', +$('dbg-haz').value);
  $('dbg-mg-go').onclick = () => sim && sim.debugNext('mg', +$('dbg-mg').value);
  $('dbg-skip').onclick = () => sim && sim.debugSkipPhase();
}

// --------------------------------------------------------------- game ------
function enterGame() {
  show('screen-game');
  ensureRenderer();
  if (!sim) net.startInputSender(Room.code(), uid, getDir);
}

function ensureRenderer() {
  if (renderer) return;
  renderer = new Renderer({
    canvas: $('game-canvas'),
    myUid: uid,
    getPlayers: Room.players,
    onPhase: onPhase,
    onVote: (target, round) => net.sendVote(Room.code(), uid, target, round),
    dom: {
      round: $('hud-round'), timer: $('hud-timer'), objective: $('hud-objective'),
      scores: $('hud-scores'), feed: $('hud-feed'), banners: $('banners'),
      card: $('intro-card'), cardTitle: $('card-title'), cardTag: $('card-tag'),
      cardRound: $('card-round'), cardMut: $('card-mut'),
      splash: $('splash'), splashList: $('splash-list'), splashQuip: $('splash-quip'),
      ballot: $('ballot'), simon: $('simon-cmd'),
      spectate: $('spectate'),
      roulette: $('roulette'), rouletteIcon: $('roulette-icon'), rouletteText: $('roulette-text'),
    },
  });
  renderer.setDelay(sim ? C.HOST_RENDER_DELAY_MS : C.RENDER_DELAY_MS);
  renderer.start();
  unsubPrivate = net.subscribePrivate(Room.code(), uid, p => renderer && renderer.setPrivateData(p));
  if (isTouchDevice()) {
    initJoystick($('screen-game'), $('joystick-base'), $('joystick-knob'));
    $('btn-emote').classList.remove('hidden');
  }
}

function stopRenderer() {
  if (renderer) { renderer.stop(); renderer = null; }
  if (unsubPrivate) { unsubPrivate(); unsubPrivate = null; }
  net.stopInputSender();
  podiumShown = false;
}

// ----------------------------------------------------------- host sim ------
function startSim(resume) {
  if (sim) return;
  sim = new HostSim({
    code: Room.code(),
    uid,
    getPlayers: Room.players,
    getMeta: Room.meta,            // lobby chaos settings live in meta/settings
    getLocalDir: getDir,           // host reads its own input locally (no RTDB loopback)
    onLocalSnap: s => { if (renderer) renderer.pushSnapshot(s); },
  });
  net.stopInputSender();           // host doesn't write /inputs for itself
  if (renderer) renderer.setDelay(C.HOST_RENDER_DELAY_MS);
  sim.debugLogSize = DEBUG;
  sim.start(resume);
  if (DEBUG) buildDebugPanel();
}
function stopSim() {
  if (sim) { sim.stop(); sim = null; }
  $('debug-panel').classList.add('hidden');
}

// ----------------------------------------------------------- room events ---
function wireRoomEvents() {
  Room.on('players', () => {
    if (!$('screen-lobby').classList.contains('hidden')) renderLobby();
  });

  Room.on('meta', () => {
    if (!$('screen-lobby').classList.contains('hidden')) renderLobby();
    routeByStatus();
  });

  // non-host clients render the published 10 Hz snapshots; the host's
  // renderer is fed locally at 30 Hz, so it ignores the RTDB echo
  Room.on('state', s => {
    if (!sim && renderer) renderer.pushSnapshot(s);
  });

  // host migration: we won the claim — rebuild the sim from the last snapshot
  Room.on('becameHost', resume => {
    if (sim) return;
    const m = Room.meta();
    if (m && (m.status === 'playing' || m.status === 'finished') && resume && resume.state) {
      ensureRenderer();
      startSim(resume);
    }
  });

  Room.on('roomGone', () => {
    stopSim();
    stopRenderer();
    show('screen-home');
    $('home-error').textContent = 'The room was closed.';
  });
}

function routeByStatus() {
  const m = Room.meta();
  if (!m) return;
  const inLobby = !$('screen-lobby').classList.contains('hidden');
  const inGame = !$('screen-game').classList.contains('hidden');
  const inPodium = !$('screen-podium').classList.contains('hidden');

  if (m.status === 'playing' && !inGame && !podiumShown) {
    enterGame();
  } else if (m.status === 'lobby' && !inLobby) {
    // host sent everyone back to the lobby
    stopSim();
    podiumShown = false;
    enterLobby();
  } else if ((inLobby || inPodium) && m.status === 'playing' && podiumShown) {
    // rematch started
    podiumShown = false;
    enterGame();
  }
}

// ------------------------------------------------------------- podium ------
function onPhase(ph) {
  if (ph === C.PH_PODIUM) {
    showPodium();
  } else if (podiumShown && ph === C.PH_INTRO) {
    podiumShown = false;       // rematch under way
    show('screen-game');
  }
}

function showPodium() {
  podiumShown = true;
  const s = Room.lastState() || {};
  const players = Room.players();
  const standings = s.st || Object.entries(players).map(([id, p]) => [id, p.score || 0])
    .sort((a, b) => b[1] - a[1]);

  // 2nd | 1st | 3rd layout
  const order = [1, 0, 2];
  $('podium-blocks').innerHTML = order
    .filter(i => standings[i])
    .map(i => {
      const [id, score] = standings[i];
      const p = players[id] || {};
      return `<div class="podium-col">
        <div class="crown">${i === 0 ? '👑' : ''}</div>
        <div class="pod-blob" style="background:${C.COLORS[p.colorIndex || 0]}"></div>
        <div class="pname">${escapeHtml(p.name || '???')}</div>
        <div class="block h${i + 1}">${i + 1}</div>
      </div>`;
    }).join('');

  $('podium-list').innerHTML = standings.slice(3).map(([id, score], i) => {
    const p = players[id] || {};
    return `<div class="row-item"><span>${i + 4}.</span>
      <span class="dot" style="background:${C.COLORS[p.colorIndex || 0]}"></span>
      <span>${escapeHtml(p.name || '???')}</span><b>${score}</b></div>`;
  }).join('');

  $('btn-rematch').classList.toggle('hidden', !Room.isHost());
  show('screen-podium');
  startConfetti($('podium-canvas'));
  sfx.victory();
}

function wirePodium() {
  $('btn-rematch').onclick = () => {
    initAudio();
    if (sim) sim.rematch();
  };
  $('btn-tolobby').onclick = async () => {
    initAudio();
    if (Room.isHost()) {
      stopSim();
      await Room.setStatus('lobby');
    }
    podiumShown = false;
    enterLobby();
  };
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
