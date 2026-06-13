// ============================================================================
// room.js — create/join/leave, presence, host migration, housekeeping.
// One room at a time. main.js listens to the events emitted here:
//   'players' (map), 'meta' (obj), 'state' (snapshot), 'becameHost' (resume),
//   'hostChanged' (uid), 'roomGone' ()
// ============================================================================
import * as C from './constants.js';
import * as net from './net.js';

const handlers = {};
export function on(ev, cb) { (handlers[ev] = handlers[ev] || []).push(cb); }
function emit(ev, ...args) { for (const cb of (handlers[ev] || [])) cb(...args); }

const R = {
  code: null, uid: null, name: '',
  players: {}, meta: null, lastState: null,
  unsubs: [], timers: [],
  claimTimer: null, finishedAt: 0, aloneArmed: false,
};

export const code = () => R.code;
export const myUid = () => R.uid;
export const players = () => R.players;
export const meta = () => R.meta;
export const lastState = () => R.lastState;
export const isHost = () => !!(R.meta && R.meta.hostUid === R.uid);

function randCode() {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * 26)];
  return s;
}

function playerNode(name, colorIndex) {
  return { name: name.slice(0, C.NAME_MAX), colorIndex, joinedAt: net.ts(),
           connected: true, lastSeen: net.ts(), score: 0 };
}

// ----------------------------------------------------------------- create --
export async function createRoom(uid, name) {
  R.uid = uid; R.name = name;
  for (let attempt = 0; attempt < 8; attempt++) {
    const codeTry = randCode();
    // The security rules only allow writing a whole room that doesn't exist
    // yet, so a same-code race loses with PERMISSION_DENIED and we reroll.
    const ok = await net.tryCreateRoom(codeTry, {
      meta: {
        createdAt: net.ts(), lastActivity: net.ts(),
        status: 'lobby', hostUid: uid, round: 0, minigameId: 0,
        matchSeed: Math.floor(Math.random() * 1e9),
      },
      players: { [uid]: playerNode(name, 0) },
    });
    if (ok) {
      await net.bumpRoomIndex(codeTry);
      await enterRoom(codeTry, uid);
      return codeTry;
    }
  }
  throw new Error('Could not find a free room code — try again.');
}

// ------------------------------------------------------------------- join --
export async function joinRoom(codeIn, uid, name) {
  const roomCode = codeIn.toUpperCase().trim();
  if (!/^[A-Z]{4}$/.test(roomCode)) throw new Error('Room codes are 4 letters, like KWXZ.');
  R.uid = uid; R.name = name;

  const metaNow = await net.readOnce(roomCode, 'meta');
  if (!metaNow) throw new Error(`Room ${roomCode} doesn't exist (or expired).`);

  const existing = await net.readOnce(roomCode, `players/${uid}`);
  if (existing) {
    // RECONNECTION: our anonymous uid persists in this browser, so if our
    // player node survived we resume our blob, color and score seamlessly.
    await net.updateAt(roomCode, `players/${uid}`, { connected: true, lastSeen: net.ts() });
    await enterRoom(roomCode, uid);
    return roomCode;
  }

  const all = (await net.readOnce(roomCode, 'players')) || {};
  if (Object.keys(all).length >= C.MAX_PLAYERS) throw new Error('Room is full (8 players max).');
  let color = firstFreeColor(all);
  await net.writeAt(roomCode, `players/${uid}`, playerNode(name, color));

  // Optimistic post-write verification instead of a transaction: the rules
  // only let each uid write its OWN players/{uid} node, so a transaction on
  // the whole players node would be rejected. Two simultaneous joins can
  // therefore briefly collide on color/capacity — the LATER joiner (by
  // joinedAt) yields: re-picks its color, or removes itself if it was #9.
  for (let i = 0; i < 3; i++) {
    const now = (await net.readOnce(roomCode, 'players')) || {};
    const mine = now[uid];
    if (!mine) throw new Error('Join failed — try again.');
    const byJoin = Object.entries(now).sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0));
    const myRank = byJoin.findIndex(([id]) => id === uid);
    if (myRank >= C.MAX_PLAYERS) {
      await net.removeAt(roomCode, `players/${uid}`);
      throw new Error('Room is full (8 players max).');
    }
    const clash = byJoin.some(([id, p], idx) =>
      id !== uid && p.colorIndex === mine.colorIndex && idx < myRank);
    if (!clash) break;
    color = firstFreeColor(now, uid);
    await net.updateAt(roomCode, `players/${uid}`, { colorIndex: color });
  }

  await enterRoom(roomCode, uid);
  return roomCode;
}

function firstFreeColor(playersMap, skipUid = null) {
  const used = new Set(Object.entries(playersMap)
    .filter(([id]) => id !== skipUid)
    .map(([, p]) => p.colorIndex));
  for (let i = 0; i < C.COLORS.length; i++) if (!used.has(i)) return i;
  return Math.floor(Math.random() * C.COLORS.length);
}

// ------------------------------------------------------------- subscribe ---
async function enterRoom(roomCode, uid) {
  R.code = roomCode;
  let sawMeta = false;

  R.unsubs.push(net.listen(roomCode, 'players', v => {
    R.players = v || {};
    armAloneCleanup();
    checkHostAlive();
    emit('players', R.players);
  }));

  R.unsubs.push(net.listen(roomCode, 'meta', v => {
    const prevHost = R.meta && R.meta.hostUid;
    const prevStatus = R.meta && R.meta.status;
    R.meta = v;
    if (!v) {
      if (sawMeta) emit('roomGone');
      return;
    }
    sawMeta = true;
    if (v.status === 'finished' && prevStatus !== 'finished') R.finishedAt = Date.now();
    if (v.hostUid !== prevHost) {
      emit('hostChanged', v.hostUid);
      if (v.hostUid === uid && prevHost && prevHost !== uid) {
        // we won the claim — resume the sim from the last snapshot we saw
        startHostDuties();
        emit('becameHost', { state: R.lastState });
      }
    }
    if (v.hostUid === uid) startHostDuties();
    checkHostAlive();
    emit('meta', v);
  }));

  R.unsubs.push(net.subscribeState(roomCode, s => {
    if (s) { R.lastState = s; emit('state', s); }
  }));

  // presence: re-arm onDisconnect each time the socket (re)connects
  R.unsubs.push(net.onConnectionState(connected => {
    if (!connected || !R.code) return;
    net.presenceOnDisconnect(roomCode, uid);
    net.updateAt(roomCode, `players/${uid}`, { connected: true, lastSeen: net.ts() }).catch(() => {});
  }));

  R.timers.push(setInterval(() => {
    if (R.code) net.updateAt(roomCode, `players/${uid}`, { lastSeen: net.ts() }).catch(() => {});
  }, C.HEARTBEAT_MS));
}

// ------------------------------------------------------- host migration ----
// If the host's connected flag goes false (onDisconnect fired) — or their
// node vanished — the remaining CONNECTED player with the earliest joinedAt
// claims meta/hostUid via a transaction after a short grace period. The
// security rules and the transaction both check the old host is down, so a
// live host can't be hijacked and exactly one claimant wins.
function checkHostAlive() {
  if (!R.meta || !R.code) return;
  const hostUid = R.meta.hostUid;
  if (!hostUid || hostUid === R.uid) { cancelClaim(); return; }
  const host = R.players[hostUid];
  const hostDown = !host || host.connected === false;
  if (!hostDown) { cancelClaim(); return; }
  if (R.claimTimer) return;

  R.claimTimer = setTimeout(async () => {
    R.claimTimer = null;
    if (!R.code || !R.meta) return;
    const h = R.players[R.meta.hostUid];
    if (h && h.connected !== false) return; // host came back during grace
    // am I the earliest-joined connected player?
    const candidates = Object.entries(R.players)
      .filter(([id, p]) => p.connected !== false && id !== R.meta.hostUid)
      .sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0));
    if (!candidates.length || candidates[0][0] !== R.uid) return;
    try {
      const dead = R.meta.hostUid;
      await net.transact(R.code, 'meta/hostUid', cur => {
        if (cur === dead || !cur) return R.uid;
        return undefined; // someone else already claimed — abort
      });
    } catch (e) { /* lost the race or rules said no — fine */ }
  }, C.HOST_CLAIM_GRACE_MS);
}
function cancelClaim() {
  if (R.claimTimer) { clearTimeout(R.claimTimer); R.claimTimer = null; }
}

// ---------------------------------------------------- host housekeeping ----
let hostTimers = [];
function startHostDuties() {
  if (hostTimers.length) return;
  hostTimers.push(setInterval(() => {
    if (!R.code) return;
    net.updateAt(R.code, 'meta', { lastActivity: net.ts() }).catch(() => {});
  }, C.ACTIVITY_BUMP_MS));
  hostTimers.push(setInterval(() => {
    if (R.code) net.bumpRoomIndex(R.code);
  }, C.ROOM_INDEX_BUMP_MS));
  hostTimers.push(setInterval(() => {
    if (!R.code) return;
    // prune players disconnected > 60s: they rejoin as spectators later
    const cutoff = Date.now() - C.PRUNE_DISCONNECTED_MS;
    for (const [id, p] of Object.entries(R.players)) {
      if (id !== R.uid && p.connected === false && (p.lastSeen || 0) < cutoff) {
        net.removeAt(R.code, `players/${id}`).catch(() => {});
        net.removeAt(R.code, `inputs/${id}`).catch(() => {});
        net.removeAt(R.code, `private/${id}`).catch(() => {});
      }
    }
    // a finished match left idle 10 minutes gets cleaned up by its host
    if (R.meta && R.meta.status === 'finished' && R.finishedAt &&
        Date.now() - R.finishedAt > C.FINISHED_IDLE_MS) {
      deleteRoom();
    }
  }, 10000));
}
function stopHostDuties() {
  for (const t of hostTimers) clearInterval(t);
  hostTimers = [];
}

// If the host is ALONE in the lobby and their browser dies, nobody is left
// to clean up — so arm a server-side onDisconnect removal of the whole room.
function armAloneCleanup() {
  if (!R.code) return;
  const alone = isHost() && Object.keys(R.players).length === 1;
  if (alone === R.aloneArmed) return;
  R.aloneArmed = alone;
  net.roomRemoveOnDisconnect(R.code, alone);
}

// ------------------------------------------------------------------ exits --
export async function leaveRoom() {
  if (!R.code) return;
  const roomCode = R.code, uid = R.uid;
  const playersSnap = { ...R.players };
  const wasHost = isHost();
  const others = Object.keys(playersSnap).filter(id => id !== uid);
  teardown();
  try {
    if (!others.length) {
      // last one out turns off the lights
      await net.removeAt(roomCode, '');
      await net.removeRoomIndexEntry(roomCode);
    } else {
      if (wasHost) {
        // graceful host handoff to the earliest-joined remaining player
        const next = others
          .map(id => [id, playersSnap[id]])
          .filter(([, p]) => p && p.connected !== false)
          .sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0))[0];
        if (next) await net.updateAt(roomCode, 'meta', { hostUid: next[0] }).catch(() => {});
      }
      await net.removeAt(roomCode, `players/${uid}`).catch(() => {});
      await net.removeAt(roomCode, `inputs/${uid}`).catch(() => {});
    }
  } catch (e) { /* leaving should never trap the user */ }
}

function teardown() {
  for (const u of R.unsubs) { try { u(); } catch (e) {} }
  for (const t of R.timers) clearInterval(t);
  stopHostDuties();
  cancelClaim();
  if (R.code) {
    net.cancelPresence(R.code, R.uid);
    net.roomRemoveOnDisconnect(R.code, false);
  }
  R.unsubs = []; R.timers = [];
  R.code = null; R.meta = null; R.players = {}; R.lastState = null;
  R.aloneArmed = false; R.finishedAt = 0;
}

// -------------------------------------------------------------- controls ---
export function setStatus(status) {
  if (!R.code || !isHost()) return Promise.resolve();
  return net.updateAt(R.code, 'meta', { status });
}
export function deleteRoom() {
  if (!R.code) return;
  const c = R.code;
  net.removeAt(c, '').catch(() => {});
  net.removeRoomIndexEntry(c);
}
