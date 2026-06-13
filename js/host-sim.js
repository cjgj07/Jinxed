// ============================================================================
// host-sim.js — the authoritative simulation. ONLY the host runs this.
//
// There is no server: the room creator's browser simulates everything at
// 30 Hz (fixed timestep, driven by a Web Worker timer so background-tab
// throttling doesn't stall the match) and publishes one compact snapshot to
// /rooms/{code}/state every 3rd tick (10 Hz). Non-host clients only write
// their own /inputs/{uid} and render snapshots.
//
// v2 (Chaos Expansion): round mutators, arena hazards, 4 new minigames,
// 8 new curses, the Voodoo Ballot, the Finale, Tall Poppy rubber-banding,
// emotes, and host-configurable lobby settings — all still host-side, all
// riding inside the existing 10 Hz snapshot.
//
// HONESTY NOTE: the host's browser necessarily sees everything — including
// SECRET and HIDDEN curses — because it computes them. That's fine for a
// game between friends. The security rules protect secrets from NON-host
// players: /private/{uid} is only readable by its owner.
// ============================================================================
import * as C from './constants.js';
import { CURSES, CURSE_IDS } from './curses.js';
import { MINIGAMES } from './minigames.js';
import { MUTATORS, MUTATOR_IDS } from './mutators.js';
import { HAZARDS, HAZARD_IDS } from './hazards.js';
import { publishState, subscribeInputs, subscribeVotes, setPrivate,
         updateAt, writeAt, removeAt } from './net.js';

// ---------------------------------------------------------------- content --
const FEED = {
  death: [
    '{name} exploded out of pure hubris.',
    '{name} is taking a short dirt nap.',
    '{name} has been un-blobbed.',
    '{name} popped like bubble wrap.',
    "{name}'s googly eyes are all that remain.",
  ],
  boom: [
    '{name} held the bomb a little too long.',
    '{name} learned what the beeping meant.',
    '{name} is now a fine mist.',
    'the bomb chose {name}. the bomb chose poorly.',
  ],
  still: [
    '{name} stood still. Bold strategy.',
    '{name} forgot the floor was lava-adjacent.',
    "{name}'s feet have opinions now.",
  ],
  lava: [
    '{name} touched the lava. It touched back.',
    '{name} is doing a flame speedrun.',
    '{name} mistook lava for carpet.',
  ],
  yeet: [
    '{name} was yeeted into next week.',
    '{name} has left the chat (physically).',
    '{name2} sent {name} to the shadow realm.',
    '{name} touched {name2} and instantly regretted it.',
  ],
  grab: [
    '{name} kidnapped the chicken.',
    'the chicken regrets meeting {name}.',
    '{name} and the chicken are NOT friends.',
  ],
  chickenfree: [
    'the chicken has outsmarted {name}.',
    'the chicken filed for emancipation from {name}.',
    '{name} fumbled the chicken. classic.',
  ],
  spread: [
    '{name} shared the fire with {name2}. how generous.',
    '{name2} caught fire from {name}. friendship over.',
  ],
  quit: [
    '{name} rage quit (or their wifi died).',
    '{name} alt-F4ed into the void.',
    '{name} has been disconnected from this plane.',
  ],
  // ------------------------------------------------------------- v2 lines --
  roomba: [
    'the roomba claims another soul.',
    '{name} lost a duel with a kitchen appliance.',
  ],
  geyser: [
    '{name} discovered geothermal energy. the hard way.',
    '{name} has been formally introduced to the ceiling.',
  ],
  anvil: [
    '{name} was flattened by standard cartoon physics.',
    'gravity sends {name} its regards.',
  ],
  sleep: [
    '{name} fell asleep at the wheel. Literally.',
    '{name} is having a little nap. mid-game. incredible.',
  ],
  zombie: [
    '{name} has joined the horde. {name2} is so proud.',
    '{name} got bit. tell their family.',
  ],
  tax: [
    '{name} was audited.',
    '{name} paid taxes for the first time. involuntarily.',
  ],
  simon: [
    '{name} cannot follow simple instructions.',
    '{name} failed a literacy check.',
  ],
  chairless: [
    '{name} did not find a chair. The floor found them.',
    'musical chairs has personally rejected {name}.',
  ],
  poppy: [
    '{name} is winning. The universe disapproves.',
  ],
  ballot: [
    '{name} voted for {name2}. Allegedly.',
    'exit polls suggest {name} deserved it.',
  ],
};

const QUIPS = [
  'Round sponsored by nobody.',
  "Remember: it's only funny because it's not happening to you.",
  'The blobs are not okay.',
  'Somebody is lying. Probably several somebodies.',
  'Accusations may now commence on voice chat.',
  'No blobs were harmed. Several were humiliated.',
  'Statistically, one of you deserved that.',
  'The roulette wheel feels no remorse.',
  'Friendship damage is not covered by warranty.',
  'That round will be discussed in therapy.',
  'The chicken sends its regards.',
  'Physics consultants were not consulted.',
  'Curses are non-refundable.',
  'Your blob did its best. Allegedly.',
  'Next round will also be unfair. Enjoy!',
  // ------------------------------------------------------------- v2 quips --
  'The roomba is unionizing.',
  'Vote responsibly. Or don\'t. Funnier that way.',
  'Today\'s weather: anvils.',
  'The taxman thanks you for your involuntary contribution.',
  'Whoever invented portals did not think about the roomba.',
  'Sleep is for the weak. And the cursed.',
  'The chairs were rented. Please stop burning the contestants.',
  'Mutations are not covered by your insurance.',
];

const SPAWNS = [
  [160, 140], [1120, 140], [160, 580], [1120, 580],
  [640, 120], [640, 600], [180, 360], [1100, 360],
];

// ---------------------------------------------------------------------------
export class HostSim {
  constructor({ code, uid, getPlayers, getLocalDir, onLocalSnap, getMeta }) {
    this.code = code;
    this.uid = uid;
    this.getPlayers = getPlayers;     // live map from room.js: uid -> player node
    this.getLocalDir = getLocalDir;   // host's own input, read locally (no RTDB loopback)
    this.onLocalSnap = onLocalSnap;   // feeds the host's own renderer at 30 Hz
    this.getMeta = getMeta || (() => null); // lobby chaos settings live in meta/settings

    this.blobs = new Map();
    this.curses = [];
    this.decoys = [];
    this.hazards = [];                // v2: active hazard instances
    this.inputs = {};
    this.votesRaw = {};               // v2: /votes node mirror (host-readable)
    this.pts = {};                    // round points (float, clamped >= 0)
    this.scores = {};                 // cumulative match scores (mirrored to /players)
    this.feed = [];
    this.events = [];
    this.toastObj = null;
    this.lastFeedMsg = '';
    this.seq = 0; this.evId = 1; this.tickCount = 0;
    this.phase = C.PH_INTRO; this.phaseEndsAt = 0; this.playStartAt = 0;
    this.round = 0; this.mgIdx = 0; this.prevMgIdx = -1;
    this.mgState = {};
    this.mutId = 0; this.prevMut = -1; this.mutState = {}; this.finale = false;
    this.arenaW = C.ARENA_W; this.arenaH = C.ARENA_H;
    this.nextCurseAt = 0;
    this.lastEff = {};                // last applied inputs (SIMON spin detection)
    this.emoteSeen = {};              // uid -> last emote timestamp processed
    this.councilPending = null;       // ballot winner, cursed at startPlay
    this.forceQuip = '';
    this.quip = ''; this.rp = null; this.standings = null; this.roundWinner = '';
    this.now = Date.now();
    this.running = false;
    this.unsubInputs = null; this.unsubVotes = null;
    this.worker = null;
    this.debugQ = { mut: null, haz: null, mg: null };  // ?debug=1 overrides
    this.debugLogSize = false;
  }

  get mg() { return MINIGAMES[this.mgIdx]; }
  get mgId() { return this.mgIdx; }
  get AW() { return this.arenaW; }    // arena bounds — TINY ARENA shrinks these
  get AH() { return this.arenaH; }

  // ----------------------------------------------------- lobby settings ----
  settings() { const m = this.getMeta(); return (m && m.settings) || {}; }
  chaosMult() { return this.settings().chaos || 1; }
  totalRounds() { return this.settings().rounds || C.ROUNDS_PER_MATCH; }
  enabledIds(allIds, offKey, minCount) {
    const off = this.settings()[offKey] || {};
    const list = allIds.filter(id => !off[id]);
    // safety floor: curses/minigames revert to ALL if settings dip below the
    // minimum; mutators/hazards (minCount 0) may legitimately be empty
    if (minCount > 0 && list.length < minCount) return allIds;
    return list;
  }
  frenzyOn() { return this.mutId === 5 || this.finale; }
  curseCap() { return this.frenzyOn() ? C.FRENZY_CURSE_CAP : C.MAX_CURSES_PER_PLAYER; }
  curseGap() {
    const [lo, hi] = this.frenzyOn()
      ? [C.FRENZY_MIN_GAP_MS, C.FRENZY_MAX_GAP_MS]
      : [C.CURSE_MIN_GAP_MS, C.CURSE_MAX_GAP_MS];
    return this.rand(lo, hi) / this.chaosMult();
  }

  // ------------------------------------------------------------ lifecycle --
  start(resume = null) {
    this.running = true;
    this.unsubInputs = subscribeInputs(this.code, v => { this.inputs = v || {}; });
    this.unsubVotes = subscribeVotes(this.code, v => { this.votesRaw = v || {}; });
    for (const [uid, p] of Object.entries(this.getPlayers())) {
      this.scores[uid] = (p && p.score) || 0;
    }
    if (resume && resume.state) this.resumeFrom(resume.state);
    else this.beginRound();

    // Web Worker timer: setInterval in workers isn't throttled to 1s when the
    // host tabs away, so the match keeps running.
    const src = `let id=null;onmessage=e=>{if(e.data==='go')id=setInterval(()=>postMessage(0),${Math.floor(1000 / C.TICK_HZ)});else clearInterval(id)}`;
    this.worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    this.acc = 0; this.lastT = performance.now();
    this.worker.onmessage = () => this.pump();
    this.worker.postMessage('go');
  }

  stop() {
    this.running = false;
    if (this.worker) { this.worker.postMessage('stop'); this.worker.terminate(); this.worker = null; }
    if (this.unsubInputs) { this.unsubInputs(); this.unsubInputs = null; }
    if (this.unsubVotes) { this.unsubVotes(); this.unsubVotes = null; }
  }

  pump() {
    if (!this.running) return;
    const t = performance.now();
    this.acc += t - this.lastT;
    this.lastT = t;
    const step = 1000 / C.TICK_HZ;
    let n = 0;
    while (this.acc >= step && n < 6) { // cap catch-up to avoid spiral of death
      this.acc -= step; n++;
      this.tickOnce(1 / C.TICK_HZ);
    }
    if (n === 6) this.acc = 0;
  }

  // ------------------------------------------------------------- helpers ---
  rand(a, b) { return a + Math.random() * (b - a); }
  pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  blob(uid) { return this.blobs.get(uid); }
  blobsAlive() { return [...this.blobs.values()].filter(b => !b.dead && !b.frozen); }
  isConnected(uid) { const p = this.getPlayers()[uid]; return !!p && p.connected !== false; }
  playerName(uid) { const p = this.getPlayers()[uid]; return p ? p.name : '???'; }
  activeCurses() { return this.curses; }
  playElapsed() { return Math.max(0, this.now - this.playStartAt); }
  endRoundEarly() {
    if (this.phase === C.PH_PLAY) this.phaseEndsAt = Math.min(this.phaseEndsAt, this.now + 1200);
  }
  fakeTagline() {
    const lies = ['★ NEW RULE: touching people heals you!', '★ BONUS: stand in corners for x2 points!',
                  '★ The walls are worth points. Hug them!', '★ Last place this round wins 50 points!'];
    return this.pick(lies);
  }

  addPts(uid, n) {
    if (this.finale && n > 0) n *= 2;          // THE FINALE: double points
    this.pts[uid] = Math.max(0, (this.pts[uid] || 0) + n);
  }
  event(k, x = 0, y = 0, u = '') { this.events.push([this.evId++, k, Math.round(x), Math.round(y), u]); }
  toast(x, s = 'info') { this.toastObj = { k: 'text', x, s, ts: this.now }; }
  privateBanner(uid, x, kind = 'secret') {
    setPrivate(this.code, uid, { banner: { x, kind, ts: Date.now() } });
  }
  setPriv(uid, obj) { setPrivate(this.code, uid, obj); }
  feedMsg(text) {
    if (text === this.lastFeedMsg) return; // never the same line twice in a row
    this.lastFeedMsg = text;
    this.feed.push(text);
    while (this.feed.length > 4) this.feed.shift();
  }
  feedSnark(kind, uid, uid2 = '') {
    const pool = FEED[kind] || FEED.death;
    let msg = this.pick(pool);
    if (msg === this.lastFeedMsg && pool.length > 1) msg = this.pick(pool.filter(m => m !== msg));
    this.feedMsg(msg.replace('{name}', this.playerName(uid)).replace('{name2}', this.playerName(uid2)));
  }

  // hazards ask where they're allowed to spawn (minigame constraints)
  hazardArea() {
    if (this.mgIdx === 4) {
      // LAST BLOB STANDING: only inside the final safe area
      const w = this.AW * C.SHRINK_END_FRACTION, h = this.AH * C.SHRINK_END_FRACTION;
      return { x0: (this.AW - w) / 2, x1: (this.AW + w) / 2,
               y0: (this.AH - h) / 2, y1: (this.AH + h) / 2 };
    }
    return { x0: 80, x1: this.AW - 80, y0: 80, y1: this.AH - 80 };
  }
  hazardBlockedAt(x, y, r) {
    return this.hazards.some(hz => {
      const def = HAZARDS[hz.hid];
      return def.blockedAt && def.blockedAt(hz, x, y, r);
    });
  }

  // ----------------------------------------------------------- round flow --
  beginRound() {
    this.round++;
    this.finale = this.round >= this.totalRounds();   // last round: NO MERCY

    // minigame: from the enabled pool, never the same twice in a row
    const mgPool = this.enabledIds(MINIGAMES.map(m => m.id), 'offM', C.MIN_ENABLED_MINIGAMES);
    if (this.debugQ.mg != null && MINIGAMES[this.debugQ.mg]) {
      this.mgIdx = this.debugQ.mg; this.debugQ.mg = null;
    } else {
      let idx = this.pick(mgPool);
      while (idx === this.prevMgIdx && mgPool.length > 1) idx = this.pick(mgPool);
      this.mgIdx = idx;
    }
    this.prevMgIdx = this.mgIdx;

    // mutator roll: 50% none / 50% one, never the same one twice in a row
    const mutPool = this.enabledIds(MUTATOR_IDS, 'offMu', 0).filter(m => m !== this.prevMut);
    if (this.debugQ.mut != null) {
      this.mutId = this.debugQ.mut; this.debugQ.mut = null;
    } else {
      this.mutId = (Math.random() < C.MUTATOR_CHANCE && mutPool.length) ? this.pick(mutPool) : 0;
    }
    if (this.mutId) this.prevMut = this.mutId;
    this.mutState = {};

    // TINY ARENA shrinks the world for everyone, every system
    const scale = (this.mutId === 8) ? C.TINY_ARENA_SCALE : 1;
    this.arenaW = Math.round(C.ARENA_W * scale);
    this.arenaH = Math.round(C.ARENA_H * scale);

    updateAt(this.code, 'meta', { round: this.round, minigameId: this.mgIdx }).catch(() => {});

    // spawn a blob for every connected player (late joiners were spectating)
    this.blobs.clear();
    this.pts = {}; this.curses = []; this.decoys = []; this.hazards = [];
    this.rp = null; this.standings = null;
    const spawns = [...SPAWNS].sort(() => Math.random() - 0.5);
    let i = 0;
    for (const [uid, p] of Object.entries(this.getPlayers())) {
      if (!p || p.connected === false) continue;
      const [sx, sy] = spawns[i++ % spawns.length];
      this.blobs.set(uid, this.newBlob(uid, sx * scale, sy * scale));
      if (!(uid in this.scores)) this.scores[uid] = (p && p.score) || 0;
    }

    this.mg.setup(this);
    if (this.mutId && MUTATORS[this.mutId].onRoundStart) MUTATORS[this.mutId].onRoundStart(this);

    // hazards: 0–2 weighted (finale guarantees at least one)
    const hazPool = this.enabledIds(HAZARD_IDS, 'offH', 0);
    let hazCount;
    if (this.debugQ.haz != null) { hazCount = 1; }
    else {
      const r = Math.random();
      hazCount = r < C.HAZARD_WEIGHTS[0] ? 0 : r < C.HAZARD_WEIGHTS[0] + C.HAZARD_WEIGHTS[1] ? 1 : 2;
      if (this.finale) hazCount = Math.max(1, hazCount);
    }
    if (!hazPool.length) hazCount = 0;   // all hazards disabled in settings
    const used = new Set();
    for (let h = 0; h < hazCount && used.size < hazPool.length; h++) {
      let hid;
      if (this.debugQ.haz != null) { hid = this.debugQ.haz; this.debugQ.haz = null; }
      else { do { hid = this.pick(hazPool); } while (used.has(hid)); }
      used.add(hid);
      const hz = { hid };
      HAZARDS[hid].setup(this, hz);
      this.hazards.push(hz);
    }

    // THE VOODOO BALLOT: tally last round's votes, curse the people's choice
    this.tallyBallot();

    this.now = Date.now();
    this.phase = C.PH_INTRO;
    this.phaseEndsAt = this.now + C.INTRO_MS;
  }

  tallyBallot() {
    this.councilPending = null;
    const counts = {};
    for (const [voter, v] of Object.entries(this.votesRaw || {})) {
      if (!v || v.r !== this.round - 1 || !v.t) continue;
      if (!this.blobs.has(v.t)) continue;             // target must be in this round
      counts[v.t] = (counts[v.t] || 0) + 1;
    }
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (top.length) {
      const best = top[0][1];
      const winners = top.filter(([, n]) => n === best).map(([u]) => u);
      this.councilPending = this.pick(winners);       // ties broken randomly
      this.toast(`🗳 THE COUNCIL HAS SPOKEN: ${this.playerName(this.councilPending)}`, 'curse');
      // joke line only — actual votes are never revealed
      const names = [...this.blobs.keys()];
      if (names.length > 1) {
        const a = this.pick(names);
        let b = this.pick(names.filter(n => n !== a));
        this.feedSnark('ballot', a, b);
      }
    }
    if (Object.keys(this.votesRaw || {}).length) {
      removeAt(this.code, 'votes').catch(() => {});   // clean slate next round
    }
  }

  newBlob(uid, x, y) {
    return {
      uid, x, y, vx: 0, vy: 0,
      r: C.BLOB_R, spdMult: 1, bumpOut: 1, launchIn: 1,
      dead: false, respawnAt: 0, respawnBlocked: false,
      invulnUntil: 0, fire: null,
      launchUntil: 0, bouncyUntil: 0, yeetCdUntil: 0,
      sleepUntil: 0,
      frozen: false, frozenAt: 0,
    };
  }

  startPlay() {
    this.phase = C.PH_PLAY;
    this.now = Date.now();
    this.playStartAt = this.now;
    this.phaseEndsAt = this.now + C.PLAY_MS;
    this.nextCurseAt = this.now + this.curseGap();
    // the council's victim starts pre-cursed with a random PUBLIC curse
    if (this.councilPending && this.blobs.has(this.councilPending)) {
      const pubs = this.enabledIds(CURSE_IDS, 'offC', C.MIN_ENABLED_CURSES)
        .filter(id => CURSES[id].tier === 'public');
      if (pubs.length) this.createCurse(this.councilPending, this.pick(pubs), false);
      this.councilPending = null;
    }
  }

  endRound() {
    if (this.mg.end) this.mg.end(this);
    // end every curse cleanly (clears fakeHud/decoys; body-snatch reveal pays off)
    for (const c of [...this.curses]) this.endCurse(c, false);

    const rp = {};
    for (const uid of this.blobs.keys()) rp[uid] = Math.round(this.pts[uid] || 0);
    this.rp = rp;
    this.roundWinner = Object.keys(rp).sort((a, b) => rp[b] - rp[a])[0] || '';
    this.quip = this.forceQuip || this.pick(QUIPS);
    this.forceQuip = '';

    for (const [uid, n] of Object.entries(rp)) {
      this.scores[uid] = (this.scores[uid] || 0) + n;
      updateAt(this.code, `players/${uid}`, { score: this.scores[uid] }).catch(() => {});
    }
    writeAt(this.code, `results/rounds/r${this.round}`,
            { points: rp, winner: this.roundWinner }).catch(() => {});

    this.phase = C.PH_RESULTS;
    this.phaseEndsAt = this.now + C.RESULTS_MS;   // 6s — voting window
  }

  showPodium() {
    this.standings = Object.entries(this.scores)
      .filter(([uid]) => this.getPlayers()[uid])
      .sort((a, b) => b[1] - a[1]);
    writeAt(this.code, 'results/final', Object.fromEntries(this.standings)).catch(() => {});
    updateAt(this.code, 'meta', { status: 'finished' }).catch(() => {});
    this.phase = C.PH_PODIUM;
    this.phaseEndsAt = this.now + 1e12; // sits here until rematch / back-to-lobby
  }

  rematch() {
    for (const uid of Object.keys(this.scores)) {
      this.scores[uid] = 0;
      updateAt(this.code, `players/${uid}`, { score: 0 }).catch(() => {});
    }
    writeAt(this.code, 'results', null).catch(() => {});
    updateAt(this.code, 'meta', { status: 'playing' }).catch(() => {});
    this.round = 0;
    this.prevMgIdx = -1; this.prevMut = -1;
    this.beginRound();
  }

  // -------------------------------------------------- host migration -------
  // Rebuild the world from the dead host's last published snapshot. Secret
  // curse internals and decoys can't be recovered (they lived only in the old
  // host's memory) — they fizzle. Public curses resume with their remaining
  // time; mutator, arena size, hazards and zombie/role state rebuild from
  // the snapshot. The minigame rebuilds from props.
  resumeFrom(s) {
    this.now = Date.now();
    this.seq = (s.seq || 0) + 1;
    this.round = s.rd || 1;
    this.mgIdx = this.prevMgIdx = s.mg || 0;
    this.mutId = s.mut || 0;
    if (this.mutId) this.prevMut = this.mutId;
    this.finale = !!s.fin;
    this.arenaW = s.aw || C.ARENA_W;
    this.arenaH = s.ah || C.ARENA_H;
    this.mutState = {};
    if (this.mutId === 6) { // GALE: resume the current wind heading
      this.mutState.windA = ((s.props && s.props.wind) || 0) / 100;
      this.mutState.windNext = this.now + C.GALE_ROTATE_MS;
    } else if (this.mutId && MUTATORS[this.mutId].onRoundStart) {
      MUTATORS[this.mutId].onRoundStart(this);
    }
    this.phase = s.ph != null ? s.ph : C.PH_PLAY;
    const remaining = Math.max(500, ((s.timers && s.timers.pe) || 0) - (s.t || 0));
    this.phaseEndsAt = this.now + remaining;
    if (this.phase === C.PH_PLAY) this.playStartAt = this.now - (C.PLAY_MS - remaining);
    if (this.phase === C.PH_PODIUM) { this.showPodium(); return; }

    this.blobs.clear();
    for (const [uid, arr] of Object.entries(s.blobs || {})) {
      const b = this.newBlob(uid, arr[0], arr[1]);
      b.vx = arr[2] || 0; b.vy = arr[3] || 0;
      const f = arr[4] || 0;
      if (f & C.F_DEAD) { b.dead = true; b.respawnAt = this.now + C.RESPAWN_MS; }
      if (f & C.F_FIRE) b.fire = { until: this.now + 1500, src: null };
      this.blobs.set(uid, b);
    }
    for (const [uid, list] of Object.entries(s.pc || {})) {
      for (const [cid, endsAt] of (Array.isArray(list[0]) ? list : [list])) {
        const def = CURSES[cid];
        if (!def || endsAt <= s.t) continue;
        const c = { cid, uid, endsAt: this.now + (endsAt - s.t), data: {}, def, ended: false };
        if (!def.onApply || def.onApply(this, c)) this.curses.push(c);
      }
    }
    // hazards: rebuild from the published props (positions survive; timers reroll)
    this.hazards = [];
    for (const p of ((s.props && s.props.hz) || [])) {
      const def = HAZARDS[p.h];
      if (!def) continue;
      const hz = { hid: p.h };
      if (def.restore) def.restore(this, hz, p); else def.setup(this, hz);
      this.hazards.push(hz);
    }
    if (this.mg.restore) this.mg.restore(this, s.props || {}, s);
    else this.mg.setup(this);
    this.feed = s.feed || [];
    this.pts = s.pts || {};
    this.nextCurseAt = this.now + this.curseGap();
    this.toast('⚡ summoning a new host…', 'sys');
    publishState(this.code, this.buildSnapshot()); // immediate: everyone sees the banner & resumes
  }

  // -------------------------------------------------------------- curses ---
  createCurse(uid, cid, announce = true) {
    const def = CURSES[cid];
    if (!def) return null;
    const c = { cid: def.cid, uid, endsAt: this.now + def.dur, data: {}, def, ended: false };
    if (def.onApply && def.onApply(this, c) === false) return null; // fizzled
    this.curses.push(c);
    if (!announce) return c;

    const name = this.playerName(uid);
    if (def.tier === 'public') {
      // roulette wheel overlay + named banner for everyone
      this.toastObj = { k: 'roulette', cid: def.cid, name, u: uid, ts: this.now };
    } else if (def.tier === 'anon') {
      this.toast(`👯 DECOY SWARM! Somebody just multiplied…`, 'curse');
    } else if (def.tier === 'secret') {
      if (!def.noVictimBanner) {
        this.privateBanner(uid, def.victimBanner ||
          `You've been secretly jinxed: ${def.icon} ${def.name}. Tell no one.`);
      }
      this.toast('👁 someone has been jinxed…', 'vague');
    } else { // hidden
      this.toast('👁 something stirs…', 'vague');
    }
    return c;
  }

  rollCurse() {
    // eligible: anyone with a blob this round, still connected, under the cap
    const counts = {};
    for (const c of this.curses) counts[c.uid] = (counts[c.uid] || 0) + 1;
    const cap = this.curseCap();
    const eligible = [...this.blobs.keys()].filter(uid =>
      this.isConnected(uid) && (counts[uid] || 0) < cap);
    if (!eligible.length) return;

    // TALL POPPY PROTOCOL: the score leader silently absorbs extra lightning
    let uid;
    const leader = Object.entries(this.scores).sort((a, b) => b[1] - a[1])[0];
    if (leader && leader[1] > 0 && eligible.includes(leader[0]) &&
        Math.random() < C.POPPY_BONUS) {
      uid = leader[0];
      if (Math.random() < 0.35) this.feedSnark('poppy', uid);
    } else {
      uid = this.pick(eligible);
    }

    const have = new Set(this.curses.filter(c => c.uid === uid).map(c => c.cid));
    const pool = this.enabledIds(CURSE_IDS, 'offC', C.MIN_ENABLED_CURSES)
      .filter(id => !have.has(id));
    if (!pool.length) return;
    this.createCurse(uid, this.pick(pool), true);
  }

  endCurse(c, fizzled) {
    if (c.ended) return;
    c.ended = true;
    const i = this.curses.indexOf(c);
    if (i >= 0) this.curses.splice(i, 1);
    if (c.def.onEnd) c.def.onEnd(this, c, fizzled);
  }

  hasCurse(uid, cid) { return this.curses.some(c => c.uid === uid && c.cid === cid); }

  // VOODOO: every active curse on the carrier moves to the toucher —
  // including VOODOO itself, timers intact. Curse hot potato.
  transferCurses(fromUid, toUid) {
    const moving = this.curses.filter(c => c.uid === fromUid);
    if (!moving.length) return;
    for (const c of moving) {
      if (this.hasCurse(toUid, c.cid)) { this.endCurse(c, true); continue; } // no duplicates
      c.uid = toUid;
      if (c.def.onTransfer) c.def.onTransfer(this, c, fromUid, toUid);
    }
    const v = this.curses.find(c => c.cid === 11 && c.uid === toUid);
    if (v) v.data.cdUntil = this.now + C.VOODOO_CD_MS;
    this.privateBanner(toUid, "🪄 You've been handed someone's problems.", 'secret');
    const b = this.blob(toUid);
    if (b) this.event('voodoo', b.x, b.y, toUid);
  }

  // -------------------------------------------------------------- decoys ---
  addDecoys(owner, n) {
    for (let i = 0; i < n; i++) {
      this.decoys.push({
        x: this.rand(60, this.AW - 60), y: this.rand(60, this.AH - 60),
        vx: 0, vy: 0, owner, wx: 0, wy: 0, nextWp: 0,
      });
    }
  }
  clearDecoys(owner) {
    for (const d of this.decoys) if (d.owner === owner) this.event('dpop', d.x, d.y);
    this.decoys = this.decoys.filter(d => d.owner !== owner);
  }

  // ------------------------------------------------------- fire & death ----
  igniteBlob(b, srcCurse) {
    if (b.dead || b.fire || this.now < b.invulnUntil) return;
    b.fire = { until: this.now + C.FIRE_FATAL_MS, src: srcCurse };
    this.event('ign', b.x, b.y, b.uid);
  }

  kill(b, cause) {
    if (b.dead) return;
    if (this.now < b.invulnUntil && cause !== 'bomb') return;
    b.dead = true;
    b.fire = null;
    b.respawnAt = this.mg.noRespawn ? Infinity : this.now + C.RESPAWN_MS;
    this.addPts(b.uid, -C.DEATH_PENALTY); // addPts floors at 0
    this.event('pop', b.x, b.y, b.uid);
    if (cause === 'fire') this.feedSnark('death', b.uid);
    if (this.mg.onDeath) this.mg.onDeath(this, b);
  }

  // ---------------------------------------------------------- main tick ----
  tickOnce(dt) {
    this.now = Date.now();
    this.tickCount++;

    // phase machine
    if (this.now >= this.phaseEndsAt) {
      if (this.phase === C.PH_INTRO) this.startPlay();
      else if (this.phase === C.PH_PLAY) this.endRound();
      else if (this.phase === C.PH_RESULTS) {
        if (this.round >= this.totalRounds()) this.showPodium();
        else this.beginRound();
      }
    }

    if (this.phase === C.PH_PLAY) this.tickPlay(dt);

    // local 30 Hz snapshot for the host's own renderer; publish at 10 Hz
    const snap = this.buildSnapshot();
    this.onLocalSnap(snap);
    if (this.tickCount % C.SNAPSHOT_EVERY === 0) {
      publishState(this.code, snap);
      if (this.debugLogSize && this.tickCount % (C.SNAPSHOT_EVERY * 50) === 0) {
        console.log(`[jinxed] snapshot size: ${JSON.stringify(snap).length} bytes`);
      }
    }
  }

  tickPlay(dt) {
    this.syncPresence();

    // curse roulette
    if (this.now >= this.nextCurseAt) {
      this.nextCurseAt = this.now + this.curseGap();
      this.rollCurse();
    }

    this.refreshBlobMods();
    const eff = this.gatherInputs();
    this.lastEff = eff;
    this.integrate(dt, eff);
    this.resolveCollisions();
    this.tickDecoys(dt);

    // hazards
    for (const hz of this.hazards) HAZARDS[hz.hid].tick(this, hz, dt);

    // mutator tick (gale rotation etc.)
    if (this.mutId && MUTATORS[this.mutId].tick) MUTATORS[this.mutId].tick(this, dt);

    // emotes ride the inputs node; turn fresh ones into events
    this.scanEmotes();

    // curses tick + expire
    for (const c of [...this.curses]) {
      if (c.def.onTick) c.def.onTick(this, c, dt);
      if (!c.ended && this.now >= c.endsAt) this.endCurse(c, false);
    }

    // fire: brief burns (fire.out) self-extinguish; source-curse expiry
    // extinguishes; otherwise 3s of burning kills
    for (const b of this.blobs.values()) {
      if (!b.fire || b.dead) continue;
      if (b.fire.out && this.now >= b.fire.out) { b.fire = null; continue; }
      if (b.fire.src && b.fire.src.ended) { b.fire = null; continue; }
      if (this.now >= b.fire.until) { this.feedSnark('lava', b.uid); this.kill(b, 'fire'); }
    }

    // respawns
    for (const b of this.blobs.values()) {
      if (b.dead && !b.respawnBlocked && this.now >= b.respawnAt) {
        const [sx, sy] = this.pick(SPAWNS);
        const scale = this.AW / C.ARENA_W;
        b.dead = false; b.x = sx * scale; b.y = sy * scale; b.vx = b.vy = 0;
        b.invulnUntil = this.now + C.INVULN_MS;
        b.fire = null;
        this.event('spawn', b.x, b.y, b.uid);
      }
    }

    this.mg.tick(this, dt);
  }

  // per-tick aggregation of curse-driven size/speed/bump multipliers
  refreshBlobMods() {
    for (const b of this.blobs.values()) {
      let r = 1, spd = 1, out = 1, lin = 1;
      for (const c of this.curses) {
        if (c.uid !== b.uid) continue;
        if (c.def.rMult) r *= c.def.rMult;
        if (c.def.speedMult) spd *= c.def.speedMult;
        if (c.def.bumpOut) out *= c.def.bumpOut;
        if (c.def.launchIn) lin *= c.def.launchIn;
      }
      b.r = C.BLOB_R * r;
      b.spdMult = spd; b.bumpOut = out; b.launchIn = lin;
    }
  }

  scanEmotes() {
    for (const [uid, inp] of Object.entries(this.inputs)) {
      if (!inp || !inp.et) continue;
      if (this.emoteSeen[uid] === inp.et) continue;
      this.emoteSeen[uid] = inp.et;
      const b = this.blob(uid);
      if (b && !b.dead) this.event('emote', b.x, b.y, `${uid}:${inp.e || 0}`);
    }
  }

  // freeze blobs of disconnected players for 5s, then despawn them
  syncPresence() {
    const players = this.getPlayers();
    for (const [uid, b] of [...this.blobs]) {
      const p = players[uid];
      if (!p) { this.blobs.delete(uid); continue; } // pruned from the room
      const connected = p.connected !== false;
      if (!connected && !b.frozen) { b.frozen = true; b.frozenAt = this.now; }
      else if (connected && b.frozen) { b.frozen = false; }
      if (b.frozen && this.now - b.frozenAt > C.FREEZE_DESPAWN_MS) {
        this.feedSnark('quit', uid);
        // end any partner-curse involving them cleanly (snatch, soulbound)
        for (const c of [...this.curses]) {
          if (c.uid === uid || ((c.cid === 4 || c.cid === 16) && c.data.partner === uid)) {
            this.endCurse(c, true);
          }
        }
        this.blobs.delete(uid);
      }
    }
  }

  // raw inputs -> per-curse transforms (moonwalk/drunk/narco) -> snatch swap
  gatherInputs() {
    const eff = {};
    for (const [uid, b] of this.blobs) {
      if (b.frozen || b.dead) { eff[uid] = { x: 0, y: 0 }; continue; }
      let inp;
      if (uid === this.uid) inp = this.getLocalDir();
      else {
        const raw = this.inputs[uid];
        inp = raw ? { x: raw.x || 0, y: raw.y || 0 } : { x: 0, y: 0 };
      }
      inp = { x: Math.max(-1, Math.min(1, inp.x)), y: Math.max(-1, Math.min(1, inp.y)) };
      for (const c of this.curses) {
        if (c.uid === uid && c.def.transformInput) inp = c.def.transformInput(this, c, inp);
      }
      eff[uid] = inp;
    }
    for (const c of this.curses) {
      if (c.cid === 4 && c.data.partner && eff[c.uid] !== undefined && eff[c.data.partner] !== undefined) {
        const tmp = eff[c.uid];
        eff[c.uid] = eff[c.data.partner];
        eff[c.data.partner] = tmp;
      }
    }
    return eff;
  }

  integrate(dt, eff) {
    const mut = this.mutId ? MUTATORS[this.mutId] : null;
    const mutSpeed = (mut && mut.speedMult) || 1;          // BENNY HILL
    const bouncyCastle = this.mutId === 3;
    const wind = this.mutId === 6 ? this.mutState.windA : null;

    for (const b of this.blobs.values()) {
      if (b.dead || b.frozen) continue;
      const inp = eff[b.uid] || { x: 0, y: 0 };
      const mgMult = this.mg.speedMult ? this.mg.speedMult(this, b.uid) : 1;
      const mult = mgMult * b.spdMult * mutSpeed;

      b.vx += inp.x * C.ACCEL * dt;
      b.vy += inp.y * C.ACCEL * dt;

      if (wind != null) {                                   // GALE WARNING
        const f = C.ACCEL * C.GALE_FORCE * dt;
        b.vx += Math.cos(wind) * f; b.vy += Math.sin(wind) * f;
      }

      const moving = Math.hypot(inp.x, inp.y) > 0.1;
      let fr = moving ? C.FRICTION_MOVE : C.FRICTION_IDLE;
      if (this.hasCurse(b.uid, 9)) fr *= C.GREASE_FRICTION_MULT; // GREASED: ice
      const damp = Math.exp(-fr * dt);
      b.vx *= damp; b.vy *= damp;

      // controlled speed cap; launched blobs decay back down instead
      const sp = Math.hypot(b.vx, b.vy), cap = C.MAX_SPEED * mult;
      if (sp > cap) {
        if (this.now < b.launchUntil) {
          const d2 = Math.exp(-C.OVERSPEED_DAMP * dt);
          b.vx *= d2; b.vy *= d2;
        } else {
          b.vx *= cap / sp; b.vy *= cap / sp;
        }
      }

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // walls: bounce while launched/helium; BOUNCY CASTLE = always elastic
      const r = b.r, bouncy = this.now < b.bouncyUntil || this.now < b.launchUntil;
      const rest = bouncyCastle ? C.BOUNCY_RESTITUTION : (bouncy ? C.WALL_RESTITUTION : 0);
      if (b.x < r) { b.x = r; b.vx = Math.abs(b.vx) * rest; }
      if (b.x > this.AW - r) { b.x = this.AW - r; b.vx = -Math.abs(b.vx) * rest; }
      if (b.y < r) { b.y = r; b.vy = Math.abs(b.vy) * rest; }
      if (b.y > this.AH - r) { b.y = this.AH - r; b.vy = -Math.abs(b.vy) * rest; }
    }
  }

  resolveCollisions() {
    const list = this.blobsAlive();
    const bumpBase = C.BUMP_IMPULSE * (this.mutId === 3 ? C.BOUNCY_BUMP_MULT : 1);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy), minD = a.r + b.r;
        if (d >= minD || d < 0.001) continue;
        const nx = dx / d, ny = dy / d;
        // soft push-apart, half the overlap each
        const push = (minD - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        // base bump impulse, scaled by GIGANTIC/TEENY profiles
        a.vx -= nx * bumpBase * 0.5 * b.bumpOut * a.launchIn;
        a.vy -= ny * bumpBase * 0.5 * b.bumpOut * a.launchIn;
        b.vx += nx * bumpBase * 0.5 * a.bumpOut * b.launchIn;
        b.vy += ny * bumpBase * 0.5 * a.bumpOut * b.launchIn;
        const rel = Math.abs((b.vx - a.vx) * nx + (b.vy - a.vy) * ny);
        if (rel > 220) this.event('bump', (a.x + b.x) / 2, (a.y + b.y) / 2);

        this.resolveTouch(a, b, nx, ny);
      }
    }
    // blobs popping decoys
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const dcy = this.decoys[i];
      for (const b of list) {
        if (Math.hypot(b.x - dcy.x, b.y - dcy.y) < b.r + C.BLOB_R) {
          this.event('dpop', dcy.x, dcy.y, dcy.owner);
          this.decoys.splice(i, 1);
          break;
        }
      }
    }
  }

  resolveTouch(a, b, nx, ny) {
    // fire spreads: toucher catches it, the source keeps burning
    if (a.fire && !b.fire) { this.igniteBlob(b, a.fire.src); this.feedSnark('spread', a.uid, b.uid); }
    else if (b.fire && !a.fire) { this.igniteBlob(a, b.fire.src); this.feedSnark('spread', b.uid, a.uid); }

    // VOODOO: hand over ALL your curses (1s transfer cooldown)
    for (const [me, them] of [[a, b], [b, a]]) {
      const v = this.curses.find(c => c.cid === 11 && c.uid === me.uid);
      if (v && this.now >= (v.data.cdUntil || 0) && !them.dead &&
          this.now >= them.invulnUntil) {
        this.transferCurses(me.uid, them.uid);
      }
    }

    // YEET HANDS (curse 3) — and in Last Blob Standing, EVERYONE yeets
    const knockMult = this.mutId === 3 ? C.BOUNCY_BUMP_MULT : 1; // BOUNCY CASTLE
    for (const [me, them, sgn] of [[a, b, 1], [b, a, -1]]) {
      const cursed = this.hasCurse(me.uid, 3);
      if (!cursed && !this.mg.allYeet) continue;
      if (this.now < me.yeetCdUntil) continue;
      me.yeetCdUntil = this.now + C.YEET_COOLDOWN_MS;
      const force = (cursed ? C.YEET_FORCE : C.LBS_YEET_FORCE) * knockMult * them.launchIn;
      them.vx = nx * force * sgn; them.vy = ny * force * sgn;
      them.launchUntil = this.now + 1500;       // wall-bounce during the flight
      me.vx -= nx * C.YEET_RECOIL * sgn; me.vy -= ny * C.YEET_RECOIL * sgn;
      this.event('yeet', them.x, them.y, them.uid);
      if (cursed && Math.random() < 0.4) this.feedSnark('yeet', them.uid, me.uid);
    }

    if (this.mg.onTouch) this.mg.onTouch(this, a, b);
  }

  tickDecoys(dt) {
    for (const d of this.decoys) {
      if (this.now >= d.nextWp) {
        d.nextWp = this.now + this.rand(600, 1600);
        d.wx = this.rand(50, this.AW - 50);
        d.wy = this.rand(50, this.AH - 50);
      }
      const dx = d.wx - d.x, dy = d.wy - d.y, l = Math.hypot(dx, dy) || 1;
      d.vx += (dx / l * C.DECOY_SPEED - d.vx) * Math.min(1, dt * 3);
      d.vy += (dy / l * C.DECOY_SPEED - d.vy) * Math.min(1, dt * 3);
      d.x += d.vx * dt; d.y += d.vy * dt;
    }
  }

  // ------------------------------------------------------- debug (?debug=1)
  debugForceCurse(cid, uid = null) {
    const targets = [...this.blobs.keys()].filter(u => this.isConnected(u));
    if (!targets.length) return;
    this.createCurse(uid || this.pick(targets), cid, true);
  }
  debugNext(kind, id) { this.debugQ[kind] = id; }   // 'mut' | 'haz' | 'mg'
  debugSkipPhase() { this.phaseEndsAt = this.now; }

  // ------------------------------------------------------------ snapshot ---
  buildSnapshot() {
    const blobs = {};
    for (const [uid, b] of this.blobs) {
      let f = 0;
      if (b.dead) f |= C.F_DEAD;
      if (this.now < b.invulnUntil) f |= C.F_INVULN;
      if (b.fire) f |= C.F_FIRE;
      if (b.frozen) f |= C.F_FROZEN;
      if (this.now < (b.sleepUntil || 0)) f |= C.F_SLEEP;
      if (this.mg.flags) f |= this.mg.flags(this, uid);
      const arr = [Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), f];
      const rm = Math.round((b.r / C.BLOB_R) * 100);
      if (rm !== 100) arr.push(rm);                  // 6th slot: radius %, only when odd-sized
      blobs[uid] = arr;
    }

    // public curse list -> {uid: [[cid, endsAt, extra]]}; extra = lava fuse 0..100
    const pc = {};
    for (const c of this.curses) {
      if (c.def.tier !== 'public') continue; // secret/hidden/anon NEVER enter shared state
      (pc[c.uid] = pc[c.uid] || []).push([c.cid, c.endsAt, c.pub || 0]);
    }

    const props = this.phase === C.PH_PLAY || this.phase === C.PH_RESULTS
      ? (this.mg.props ? this.mg.props(this) : {}) : {};
    if (this.decoys.length) {
      props.dec = this.decoys.map(d => [Math.round(d.x), Math.round(d.y), d.owner]);
    }
    if (this.hazards.length && this.phase === C.PH_PLAY) {
      props.hz = this.hazards.map(hz => HAZARDS[hz.hid].props(this, hz));
    }
    if (this.mutId && MUTATORS[this.mutId].props) {
      Object.assign(props, MUTATORS[this.mutId].props(this));
    }
    // SOULBOUND ropes are public — render needs both ends
    const ropes = this.curses.filter(c => c.cid === 16 && c.data.partner)
      .map(c => [c.uid, c.data.partner]);
    if (ropes.length) props.rope = ropes;

    const pts = {};
    for (const uid of this.blobs.keys()) pts[uid] = Math.round(this.pts[uid] || 0);

    const snap = {
      seq: this.seq++,
      t: this.now,
      ph: this.phase,
      rd: this.round,
      mg: this.mgIdx,
      blobs, props, pc, pts,
      timers: { pe: this.phaseEndsAt },
      feed: this.feed,
      ev: this.events.slice(-12),
    };
    if (this.mutId) snap.mut = this.mutId;
    if (this.finale) snap.fin = 1;
    if (this.arenaW !== C.ARENA_W) { snap.aw = this.arenaW; snap.ah = this.arenaH; }
    if (this.toastObj) snap.toast = this.toastObj;
    if (this.phase === C.PH_RESULTS) {
      snap.rp = this.rp; snap.quip = this.quip; snap.win = this.roundWinner;
      // live anonymous vote tally for the ballot UI (counts only, never voters)
      const tally = {};
      for (const v of Object.values(this.votesRaw || {})) {
        if (v && v.r === this.round && v.t) tally[v.t] = (tally[v.t] || 0) + 1;
      }
      if (Object.keys(tally).length) snap.votes = tally;
    }
    if (this.phase === C.PH_PODIUM && this.standings) snap.st = this.standings;
    if (this.events.length > 24) this.events = this.events.slice(-12);
    return snap;
  }
}
