// ============================================================================
// net.js — the only module that talks to Firebase.
// Realtime Database layout (see SETUP.md for the full schema):
//   /rooms/{CODE}/meta | players | inputs | state | private | results
//   /roomIndex/{CODE} = lastActivity   (queryable index for serverless GC,
//                       because granting read on all of /rooms would expose
//                       the /private subtrees — see firebase/database.rules.json)
// ============================================================================
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, signInAnonymously, onAuthStateChanged,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getDatabase, ref, child, get, set, update, remove, onValue, off,
  onDisconnect, runTransaction, serverTimestamp,
  query, orderByValue, endAt, limitToFirst,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js';
import { INPUT_SEND_MIN_MS, STALE_ROOM_MS, EMOTE_CD_MS } from './constants.js';

let app = null, auth = null, db = null;

export function initFirebase(config) {
  app = initializeApp(config);
  auth = getAuth(app);
  db = getDatabase(app);
}

// Anonymous auth gives a uid that persists in this browser (localStorage),
// which is what makes reconnection + security rules possible.
export function ensureAuth() {
  return new Promise((resolve, reject) => {
    onAuthStateChanged(auth, user => {
      if (user) resolve(user.uid);
      else signInAnonymously(auth).catch(reject);
    });
  });
}

export const ts = serverTimestamp; // re-export for room.js
export function roomPath(code, ...segs) {
  return ref(db, ['rooms', code, ...segs].join('/'));
}

// ------------------------------------------------------- generic helpers ---
export function writeAt(code, path, val) { return set(roomPath(code, path), val); }
export function updateAt(code, path, obj) { return update(roomPath(code, path), obj); }
export function removeAt(code, path) { return remove(roomPath(code, path)); }
export function readOnce(code, path) {
  return get(roomPath(code, path)).then(s => s.val());
}
export function listen(code, path, cb) {
  const r = roomPath(code, path);
  const h = onValue(r, snap => cb(snap.val()));
  return () => off(r, 'value', h);
}
export function transact(code, path, fn) {
  return runTransaction(roomPath(code, path), fn);
}

// ----------------------------------------------------------- presence ------
export function onConnectionState(cb) {
  const r = ref(db, '.info/connected');
  const h = onValue(r, snap => cb(snap.val() === true));
  return () => off(r, 'value', h);
}
export function presenceOnDisconnect(code, uid) {
  // When the socket drops, the server flips our connected flag and stamps
  // lastSeen — this is what host-migration and freeze/despawn key off.
  const p = roomPath(code, `players/${uid}`);
  onDisconnect(child(p, 'connected')).set(false);
  onDisconnect(child(p, 'lastSeen')).set(serverTimestamp());
}
export function cancelPresence(code, uid) {
  const p = roomPath(code, `players/${uid}`);
  onDisconnect(child(p, 'connected')).cancel();
  onDisconnect(child(p, 'lastSeen')).cancel();
}
export function roomRemoveOnDisconnect(code, enable) {
  const r = roomPath(code, '');
  const idx = ref(db, `roomIndex/${code}`);
  if (enable) { onDisconnect(r).remove(); onDisconnect(idx).remove(); }
  else { onDisconnect(r).cancel(); onDisconnect(idx).cancel(); }
}

// -------------------------------------------------------- room creation ----
// Atomic create-if-absent: the security rules only allow writing a whole room
// node when it doesn't exist yet, so a code collision comes back as
// PERMISSION_DENIED and we simply roll a new code. (A runTransaction here
// would need read access to the whole room — including /private — which the
// rules deliberately forbid.)
export async function tryCreateRoom(code, initialData) {
  try {
    await set(roomPath(code, ''), initialData);
    return true;
  } catch (e) {
    if (String(e).toLowerCase().includes('permission')) return false;
    throw e;
  }
}

export function bumpRoomIndex(code) {
  return set(ref(db, `roomIndex/${code}`), Date.now()).catch(() => {});
}

export function removeRoomIndexEntry(code) {
  return remove(ref(db, `roomIndex/${code}`)).catch(() => {});
}

// -------------------------------------------- serverless garbage collect ---
// Called opportunistically from the home screen: find a few rooms whose
// index timestamp is >2h old and delete them. The rules allow ANYONE to
// delete a room whose meta/lastActivity is older than 2h, so this needs no
// backend and no cron.
export async function sweepStaleRooms() {
  try {
    const q = query(ref(db, 'roomIndex'), orderByValue(),
                    endAt(Date.now() - STALE_ROOM_MS), limitToFirst(5));
    const snap = await get(q);
    const stale = snap.val() || {};
    for (const code of Object.keys(stale)) {
      await remove(ref(db, `rooms/${code}`)).catch(() => {}); // denied if not actually stale
      await remove(ref(db, `roomIndex/${code}`)).catch(() => {});
    }
  } catch (e) { /* GC is best-effort */ }
}

// ----------------------------------------------------------- input send ----
// Write our input vector ONLY when it changes, at most ~10x/sec. The host
// never calls this for itself — it reads its own gamepad/keys directly.
// NOTE: movement uses update() (not set) so the emote fields e/et survive —
// the rules' emote rate-limit compares et against its previous value.
let inputTimer = null, lastSent = '', inputCode = null, inputUid = null;
export function startInputSender(code, uid, getDir) {
  stopInputSender();
  lastSent = '';
  inputCode = code; inputUid = uid;
  inputTimer = setInterval(() => {
    const d = getDir();
    const key = `${d.x.toFixed(2)},${d.y.toFixed(2)}`;
    if (key === lastSent) return;
    lastSent = key;
    update(roomPath(code, `inputs/${uid}`),
        { x: +d.x.toFixed(2), y: +d.y.toFixed(2), t: Date.now() }).catch(() => {});
  }, INPUT_SEND_MIN_MS);
}
export function stopInputSender() {
  if (inputTimer) { clearInterval(inputTimer); inputTimer = null; }
  inputCode = null; inputUid = null;
}

// ------------------------------------------------------------- emotes ------
// Emotes ride the existing inputs node (e = emote index, et = timestamp) —
// no new high-rate node. Rate-limited to 1/s here AND in the security rules.
let lastEmoteAt = 0;
export function sendEmote(code, uid, emoteIdx) {
  const now = Date.now();
  if (now - lastEmoteAt < EMOTE_CD_MS) return false;
  lastEmoteAt = now;
  update(roomPath(code, `inputs/${uid}`), { e: emoteIdx, et: now }).catch(() => {});
  return true;
}

// -------------------------------------------------------------- votes ------
// THE VOODOO BALLOT: one tiny write per player per round, write-own only.
// Rules make votes readable ONLY by the current host (who tallies them) —
// vote counts are published anonymously through the snapshot, voters never.
export function sendVote(code, uid, targetUid, round) {
  return set(roomPath(code, `votes/${uid}`), { t: targetUid, r: round }).catch(() => {});
}
export function subscribeVotes(code, cb) { return listen(code, 'votes', cb); }

// --------------------------------------------------------- snapshots -------
// The whole shared game state is ONE node written with ONE set() per
// snapshot: one billed write, one event for listeners, no partial tearing.
export function publishState(code, snap) {
  return set(roomPath(code, 'state'), snap).catch(() => {});
}
export function subscribeState(code, cb) { return listen(code, 'state', cb); }
export function subscribeInputs(code, cb) { return listen(code, 'inputs', cb); }

// --------------------------------------------------------- private ---------
// Per-player secret channel. Rules: readable only by that uid, writable only
// by the host. This is what keeps SECRET/HIDDEN curses out of dev-tools view.
export function setPrivate(code, uid, obj) {
  return update(roomPath(code, `private/${uid}`), obj).catch(() => {});
}
export function subscribePrivate(code, uid, cb) {
  return listen(code, `private/${uid}`, cb);
}
