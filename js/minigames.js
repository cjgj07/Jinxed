// ============================================================================
// minigames.js — the 9 minigames (5 original + 4 from the Chaos Expansion).
// All logic runs on the HOST inside host-sim.js, which calls these hooks:
//   setup(sim)            round start (host builds sim.mgState)
//   restore(sim, props)   host-migration: rebuild internal state from the
//                         last published snapshot's props (best effort)
//   tick(sim, dt)         every sim tick during PLAY
//   onTouch(sim, a, b)    two live blobs collided
//   onDeath(sim, blob)    a blob died (after the generic death handling)
//   speedMult(sim, uid)   per-player speed multiplier (bomb chase / chicken)
//   flags(sim, uid)       extra snapshot flag bits (bomb/chicken/zombie/hat)
//   end(sim)              round over — award any rank-based points
//   props(sim)            compact object for the public snapshot
// Points are awarded through sim.addPts(uid, n) as the round runs.
//
// v2 note: arena bounds are sim.AW × sim.AH (not the raw constants) so the
// TINY ARENA mutator shrinks every game without special cases.
// ============================================================================
import * as C from './constants.js';

const M = {};

// ----------------------------------------------------- 0 KING OF THE HILL --
M.koth = {
  id: 0, name: 'KING OF THE HILL', icon: '👑',
  tagline: 'Stand in the circle. Yes, even with Lava Feet.',
  setup(sim) {
    sim.mgState = { hx: 0, hy: 0, nextMove: 0 };
    moveHill(sim);
    sim.mgState.nextMove = sim.now + C.HILL_MOVE_MS;
  },
  restore(sim, props) {
    const h = (props && props.hill) || [sim.AW / 2, sim.AH / 2];
    sim.mgState = { hx: h[0], hy: h[1], nextMove: sim.now + C.HILL_MOVE_MS };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    if (sim.now >= s.nextMove) {
      moveHill(sim);
      s.nextMove = sim.now + C.HILL_MOVE_MS;
      sim.event('hillmove', s.hx, s.hy);
    }
    for (const b of sim.blobsAlive()) {
      if (Math.hypot(b.x - s.hx, b.y - s.hy) < C.HILL_R) {
        sim.addPts(b.uid, C.HILL_PTS_PER_SEC * dt);
      }
    }
  },
  props(sim) { return { hill: [Math.round(sim.mgState.hx), Math.round(sim.mgState.hy), C.HILL_R] }; },
};
function moveHill(sim) {
  const m = Math.min(C.HILL_R + 60, sim.AW * 0.35);
  sim.mgState.hx = sim.rand(m, sim.AW - m);
  sim.mgState.hy = sim.rand(m, sim.AH - m);
}

// --------------------------------------------------------- 1 COIN GOBLIN ---
M.coin = {
  id: 1, name: 'COIN GOBLIN', icon: '🪙',
  tagline: 'Grab coins. The fat golden one is a trap. Grab it anyway.',
  setup(sim) {
    sim.mgState = { coins: [], acc: 0, nextBig: sim.now + C.BIGCOIN_EVERY_MS };
  },
  restore(sim, props) {
    sim.mgState = {
      coins: ((props && props.coins) || []).map(c => ({ x: c[0], y: c[1], big: !!c[2] })),
      acc: 0, nextBig: sim.now + C.BIGCOIN_EVERY_MS,
    };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    coinRain(sim, s, dt);
    // the fat golden pileup coin
    if (sim.now >= s.nextBig) {
      s.nextBig = sim.now + C.BIGCOIN_EVERY_MS;
      s.coins.push({ x: sim.rand(120, sim.AW - 120), y: sim.rand(120, sim.AH - 120), big: true });
      sim.event('bigcoin', 0, 0);
    }
    const bigs = s.coins.filter(c => c.big);
    for (const b of sim.blobsAlive()) {
      coinPickups(sim, s, b);
      if (bigs.length) {
        let best = bigs[0], bd = Infinity;
        for (const c of bigs) {
          const d = Math.hypot(c.x - b.x, c.y - b.y);
          if (d < bd) { bd = d; best = c; }
        }
        if (bd > 1) {
          const f = C.ACCEL * C.BIGCOIN_MAGNET * dt;
          b.vx += (best.x - b.x) / bd * f;
          b.vy += (best.y - b.y) / bd * f;
        }
      }
    }
  },
  props(sim) {
    return { coins: sim.mgState.coins.map(c => [Math.round(c.x), Math.round(c.y), c.big ? 1 : 0]) };
  },
};
// shared coin helpers (Coin Goblin + Tax Collector)
function coinRain(sim, s, dt) {
  s.acc += dt * C.COINS_PER_SEC;
  while (s.acc >= 1) {
    s.acc -= 1;
    s.coins.push({ x: sim.rand(40, sim.AW - 40), y: sim.rand(40, sim.AH - 40), big: false });
    if (s.coins.length > 50) s.coins.shift();
  }
}
function coinPickups(sim, s, b) {
  for (let i = s.coins.length - 1; i >= 0; i--) {
    const c = s.coins[i];
    const r = (c.big ? C.BIGCOIN_R : C.COIN_R) + b.r;
    if (Math.hypot(b.x - c.x, b.y - c.y) < r) {
      sim.addPts(b.uid, c.big ? C.BIGCOIN_PTS : C.COIN_PTS);
      sim.event(c.big ? 'bigget' : 'coin', c.x, c.y, b.uid);
      s.coins.splice(i, 1);
    }
  }
}

// ---------------------------------------------------------- 2 HOT POTATO ---
M.potato = {
  id: 2, name: 'HOT POTATO', icon: '💣',
  tagline: "Pass the bomb by touching people. Don't be holding it.",
  setup(sim) {
    sim.mgState = { holder: null, fuseAt: 0, passCdUntil: 0, nextBombAt: sim.now + 500 };
  },
  restore(sim, props) {
    const holder = props && props.bomb && props.bomb[0] ? props.bomb[0] : null;
    sim.mgState = {
      holder, passCdUntil: 0,
      fuseAt: sim.now + sim.rand(C.BOMB_FUSE_MIN_MS, C.BOMB_FUSE_MAX_MS), // fuse rerolled — it was hidden anyway
      nextBombAt: holder ? 0 : sim.now + C.BOMB_RESPAWN_GAP_MS,
    };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    const holderBlob = s.holder ? sim.blob(s.holder) : null;
    if (s.holder && (!holderBlob || holderBlob.dead || !sim.isConnected(s.holder))) {
      // holder vanished — bomb fizzles, new one shortly
      s.holder = null;
      s.nextBombAt = sim.now + C.BOMB_RESPAWN_GAP_MS;
    }
    if (!s.holder) {
      if (sim.now >= s.nextBombAt) {
        const alive = sim.blobsAlive();
        if (alive.length) {
          s.holder = sim.pick(alive).uid;
          s.fuseAt = sim.now + sim.rand(C.BOMB_FUSE_MIN_MS, C.BOMB_FUSE_MAX_MS);
          sim.event('bombspawn', 0, 0, s.holder);
          // anyone whose respawn was blocked by the last blast may return now
          for (const b of sim.blobs.values()) {
            if (b.dead && b.respawnBlocked) { b.respawnBlocked = false; b.respawnAt = sim.now; }
          }
        }
      }
      return;
    }
    if (sim.now >= s.fuseAt) {
      const h = sim.blob(s.holder);
      sim.event('boom', Math.round(h.x), Math.round(h.y), s.holder);
      sim.feedSnark('boom', s.holder);
      sim.kill(h, 'bomb');
      h.respawnBlocked = true;                       // no respawn until next bomb cycle
      for (const b of sim.blobsAlive()) sim.addPts(b.uid, C.BOMB_SURVIVE_PTS);
      s.holder = null;
      s.nextBombAt = sim.now + C.BOMB_RESPAWN_GAP_MS;
    }
  },
  onTouch(sim, a, b) {
    const s = sim.mgState;
    if (!s.holder || sim.now < s.passCdUntil) return;
    let from = null, to = null;
    if (a.uid === s.holder) { from = a; to = b; }
    else if (b.uid === s.holder) { from = b; to = a; }
    if (!to || to.dead) return;
    s.holder = to.uid;
    s.passCdUntil = sim.now + C.BOMB_PASS_CD_MS;
    sim.event('pass', Math.round(to.x), Math.round(to.y), to.uid);
  },
  speedMult(sim, uid) { return sim.mgState.holder === uid ? C.BOMB_SPEED_MULT : 1; },
  flags(sim, uid) { return sim.mgState.holder === uid ? C.F_BOMB : 0; },
  props(sim) {
    const s = sim.mgState;
    // exact fuse stays host-side; we only publish a coarse "urgency" so the
    // beeps can accelerate without making the timer readable in dev tools
    let urg = 0;
    if (s.holder) {
      const left = s.fuseAt - sim.now;
      urg = left < 3000 ? 3 : left < 6500 ? 2 : 1;
    }
    return { bomb: [s.holder || '', urg] };
  },
};

// ------------------------------------------------------- 3 CHICKEN THIEF ---
M.chicken = {
  id: 3, name: 'CHICKEN THIEF', icon: '🐔',
  tagline: 'Hold the chicken. The chicken does not want this.',
  setup(sim) {
    sim.mgState = {
      cx: sim.AW / 2, cy: sim.AH / 2, cvx: 0, cvy: 0,
      holder: null, wx: sim.AW / 2, wy: sim.AH / 2, nextWp: 0, grabCdUntil: 0,
    };
  },
  restore(sim, props) {
    const ch = (props && props.chick) || [sim.AW / 2, sim.AH / 2, ''];
    sim.mgState = {
      cx: ch[0], cy: ch[1], cvx: 0, cvy: 0, holder: ch[2] || null,
      wx: ch[0], wy: ch[1], nextWp: 0, grabCdUntil: 0,
    };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    if (s.holder) {
      const h = sim.blob(s.holder);
      if (!h || h.dead || !sim.isConnected(s.holder)) { looseChicken(sim); return; }
      s.cx = h.x; s.cy = h.y - h.r - 14;
      sim.addPts(s.holder, C.CHICKEN_PTS_PER_SEC * dt);
      return;
    }
    // erratic AI: wander toward a waypoint, flee any nearby blob
    if (sim.now >= s.nextWp) {
      s.nextWp = sim.now + sim.rand(700, 1800);
      s.wx = sim.rand(60, sim.AW - 60);
      s.wy = sim.rand(60, sim.AH - 60);
    }
    let dx = s.wx - s.cx, dy = s.wy - s.cy, panic = false;
    for (const b of sim.blobsAlive()) {
      const d = Math.hypot(b.x - s.cx, b.y - s.cy);
      if (d < C.CHICKEN_FLEE_R && d > 1) {
        dx += (s.cx - b.x) / d * 300; dy += (s.cy - b.y) / d * 300; panic = true;
      }
    }
    const l = Math.hypot(dx, dy) || 1;
    const sp = C.CHICKEN_SPEED * (panic ? 1.5 : 0.8);
    s.cvx += (dx / l * sp - s.cvx) * Math.min(1, dt * 4);
    s.cvy += (dy / l * sp - s.cvy) * Math.min(1, dt * 4);
    s.cx += s.cvx * dt; s.cy += s.cvy * dt;
    if (s.cx < 20) { s.cx = 20; s.cvx = Math.abs(s.cvx); }
    if (s.cx > sim.AW - 20) { s.cx = sim.AW - 20; s.cvx = -Math.abs(s.cvx); }
    if (s.cy < 20) { s.cy = 20; s.cvy = Math.abs(s.cvy); }
    if (s.cy > sim.AH - 20) { s.cy = sim.AH - 20; s.cvy = -Math.abs(s.cvy); }
    // grab
    if (sim.now >= s.grabCdUntil) {
      for (const b of sim.blobsAlive()) {
        if (Math.hypot(b.x - s.cx, b.y - s.cy) < b.r + 14) {
          s.holder = b.uid;
          sim.event('grab', Math.round(s.cx), Math.round(s.cy), b.uid);
          sim.feedSnark('grab', b.uid);
          break;
        }
      }
    }
  },
  onTouch(sim, a, b) {
    const s = sim.mgState;
    if (s.holder !== a.uid && s.holder !== b.uid) return;
    const loser = s.holder;
    looseChicken(sim);
    sim.feedSnark('chickenfree', loser);
  },
  onDeath(sim, blob) {
    if (sim.mgState.holder === blob.uid) looseChicken(sim);
  },
  speedMult(sim, uid) { return sim.mgState.holder === uid ? C.CHICKEN_SLOW_MULT : 1; },
  flags(sim, uid) { return sim.mgState.holder === uid ? C.F_CHICKEN : 0; },
  props(sim) {
    const s = sim.mgState;
    return { chick: [Math.round(s.cx), Math.round(s.cy), s.holder || ''] };
  },
};
function looseChicken(sim) {
  const s = sim.mgState;
  s.holder = null;
  s.grabCdUntil = sim.now + C.CHICKEN_GRAB_CD_MS;
  const a = sim.rand(0, Math.PI * 2);
  s.cvx = Math.cos(a) * C.CHICKEN_LAUNCH;
  s.cvy = Math.sin(a) * C.CHICKEN_LAUNCH;
  s.nextWp = 0;
  sim.event('drop', Math.round(s.cx), Math.round(s.cy));
}

// -------------------------------------------------- 4 LAST BLOB STANDING ---
M.lastblob = {
  id: 4, name: 'LAST BLOB STANDING', icon: '🌋',
  tagline: 'The floor is shrinking. Everyone has Yeet Hands. Goodbye.',
  noRespawn: true,
  allYeet: true, // every touch launches — handled in host-sim resolveTouch
  setup(sim) { sim.mgState = { deaths: [] }; },
  restore(sim) {
    // death ORDER is lost across migration; the already-dead get grouped at
    // the bottom in arbitrary order. Honest tradeoff, noted here.
    sim.mgState = { deaths: [...sim.blobs.values()].filter(b => b.dead).map(b => b.uid) };
  },
  safeRect(sim) {
    const f = 1 - (1 - C.SHRINK_END_FRACTION) * Math.min(1, sim.playElapsed() / C.PLAY_MS);
    const w = sim.AW * f, h = sim.AH * f;
    return [(sim.AW - w) / 2, (sim.AH - h) / 2, w, h];
  },
  tick(sim) {
    const [x, y, w, h] = this.safeRect(sim);
    for (const b of sim.blobsAlive()) {
      const out = b.x < x || b.x > x + w || b.y < y || b.y > y + h;
      if (out && !b.fire) {
        sim.igniteBlob(b, null); // arena lava: no source curse, never expires
        sim.feedSnark('lava', b.uid);
      }
    }
    if (sim.blobsAlive().length <= 1) sim.endRoundEarly();
  },
  onDeath(sim, blob) { sim.mgState.deaths.push(blob.uid); },
  end(sim) {
    // survivors first (closest to arena center wins ties), then deaths reversed
    const cx = sim.AW / 2, cy = sim.AH / 2;
    const alive = sim.blobsAlive()
      .sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
    const order = [...alive.map(b => b.uid), ...sim.mgState.deaths.slice().reverse()];
    order.forEach((uid, i) => sim.addPts(uid, C.LBS_RANK_PTS[Math.min(i, C.LBS_RANK_PTS.length - 1)]));
  },
  props(sim) { return { safe: this.safeRect(sim).map(Math.round) }; },
};

// ==========================================================================
// v2 — CHAOS EXPANSION minigames (5..8)
// ==========================================================================

// ------------------------------------------------------ 5 MUSICAL CHAIRS ---
// Cheerful music, then it STOPS (abruptly, mid-Discord-sentence — that's the
// joke) and (alive − 1) chairs appear. 3 seconds to claim one. Chairless
// players ignite. Repeat with one fewer chair until one blob remains.
M.chairs = {
  id: 5, name: 'MUSICAL CHAIRS', icon: '🪑',
  tagline: 'When the music stops, so does somebody.',
  setup(sim) {
    sim.mgState = {
      mode: 0, chairs: [], scrambleEndsAt: 0,
      nextStopAt: sim.now + C.INTRO_MS + sim.rand(C.MC_MUSIC_MIN_MS, C.MC_MUSIC_MAX_MS),
      won: false,
    };
  },
  restore(sim, props) {
    const mc = (props && props.mc) || {};
    sim.mgState = {
      mode: mc.m || 0,
      chairs: (mc.ch || []).map(c => ({ x: c[0], y: c[1], claimed: '' })),
      scrambleEndsAt: sim.now + C.MC_SCRAMBLE_MS,
      nextStopAt: sim.now + sim.rand(C.MC_MUSIC_MIN_MS, C.MC_MUSIC_MAX_MS),
      won: false,
    };
  },
  tick(sim) {
    const s = sim.mgState;
    const alive = sim.blobsAlive();
    if (!s.won && alive.length === 1 && sim.blobs.size > 1) {
      s.won = true;
      sim.addPts(alive[0].uid, C.MC_WIN_PTS);
      sim.toast(`🪑 ${sim.playerName(alive[0].uid)} gets the last chair!`, 'reveal');
      sim.endRoundEarly();
      return;
    }
    if (s.mode === 0) {                       // music plays, blobs mill around
      if (sim.now >= s.nextStopAt && alive.length > 1) {
        // THE MUSIC STOPS.
        s.mode = 1;
        s.scrambleEndsAt = sim.now + C.MC_SCRAMBLE_MS;
        s.chairs = placeChairs(sim, alive.length - 1);
        sim.event('musicstop', 0, 0);
      }
      return;
    }
    // scramble: first blob fully inside an unclaimed chair claims it
    const owners = new Set(s.chairs.map(c => c.claimed).filter(Boolean));
    for (const ch of s.chairs) {
      if (ch.claimed) continue;
      for (const b of alive) {
        if (owners.has(b.uid)) continue;
        // "fully inside" — GIGANTIC blobs literally cannot fit. intentional.
        if (Math.hypot(b.x - ch.x, b.y - ch.y) < Math.max(4, C.MC_CHAIR_R - b.r * 0.7)) {
          ch.claimed = b.uid; owners.add(b.uid);
          sim.event('sat', ch.x, ch.y, b.uid);
          break;
        }
      }
    }
    if (sim.now >= s.scrambleEndsAt) {
      // resolve the cut: seated survive (+pts), chairless ignite
      for (const b of alive) {
        if (owners.has(b.uid)) sim.addPts(b.uid, C.MC_CUT_PTS);
        else if (!b.fire) {
          sim.igniteBlob(b, null);
          sim.feedSnark('chairless', b.uid);
        }
      }
      s.mode = 0; s.chairs = [];
      s.nextStopAt = sim.now + sim.rand(C.MC_MUSIC_MIN_MS, C.MC_MUSIC_MAX_MS);
    }
  },
  props(sim) {
    const s = sim.mgState;
    const o = { mc: { m: s.mode } };
    if (s.chairs.length) o.mc.ch = s.chairs.map(c => [Math.round(c.x), Math.round(c.y), c.claimed ? 1 : 0]);
    return o;
  },
};
function placeChairs(sim, n) {
  const chairs = [];
  for (let i = 0; i < n; i++) {
    let x = sim.AW / 2, y = sim.AH / 2;
    for (let tries = 0; tries < 40; tries++) {
      x = sim.rand(70, sim.AW - 70); y = sim.rand(70, sim.AH - 70);
      const clear = !chairs.some(c => Math.hypot(c.x - x, c.y - y) < C.MC_CHAIR_R * 2.6) &&
                    !sim.hazardBlockedAt(x, y, C.MC_CHAIR_R); // never on a geyser
      if (clear) break;
    }
    chairs.push({ x, y, claimed: '' });
  }
  return chairs;
}

// ----------------------------------------------------------- 6 INFECTION ---
M.infection = {
  id: 6, name: 'INFECTION', icon: '🧟',
  tagline: "One of you is patient zero. Don't hug anybody.",
  setup(sim) {
    const all = [...sim.blobs.keys()];
    const zero = all.length ? sim.pick(all) : null;
    sim.mgState = {
      z: zero ? { [zero]: true } : {}, zero,
      graceUntil: 0, fallen: false, nextGroan: 0,
    };
  },
  restore(sim, props, snap) {
    // zombie state survives migration via the F_ZOMBIE flag in blobs
    const z = {};
    for (const [uid, arr] of Object.entries((snap && snap.blobs) || {})) {
      if ((arr[4] || 0) & C.F_ZOMBIE) z[uid] = true;
    }
    sim.mgState = { z, zero: null, graceUntil: 0, fallen: false, nextGroan: 0 };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    if (!s.graceUntil) s.graceUntil = sim.now + C.INF_GRACE_MS; // first PLAY tick
    const alive = sim.blobsAlive();
    let zCount = 0;
    for (const b of alive) {
      if (s.z[b.uid]) zCount++;
      else sim.addPts(b.uid, C.INF_SURVIVE_PPS * dt);
    }
    // ambient groans
    if (zCount && sim.now >= s.nextGroan) {
      s.nextGroan = sim.now + sim.rand(2000, 3500);
      const zs = alive.filter(b => s.z[b.uid]);
      if (zs.length) { const z = sim.pick(zs); sim.event('groan', z.x, z.y, z.uid); }
    }
    // civilization has fallen
    if (!s.fallen && alive.length > 0 && zCount === alive.length &&
        Object.keys(s.z).length >= sim.blobs.size) {
      s.fallen = true;
      sim.forceQuip = 'civilization has fallen.';
      sim.toast('🧟 CIVILIZATION HAS FALLEN', 'curse');
      sim.endRoundEarly();
    }
  },
  onTouch(sim, a, b) {
    const s = sim.mgState;
    const za = !!s.z[a.uid], zb = !!s.z[b.uid];
    if (za === zb) return;
    const zombie = za ? a : b, victim = za ? b : a;
    // patient zero gets a grace period so spawn-adjacency isn't instant death
    if (zombie.uid === s.zero && sim.now < s.graceUntil) return;
    if (victim.dead || sim.now < victim.invulnUntil) return;
    s.z[victim.uid] = true;
    sim.addPts(zombie.uid, C.INF_CONVERT_PTS);
    sim.event('infect', victim.x, victim.y, victim.uid);
    sim.feedSnark('zombie', victim.uid, zombie.uid);
  },
  speedMult(sim, uid) { return sim.mgState.z[uid] ? C.INF_ZOMBIE_SPEED : 1; },
  flags(sim, uid) { return sim.mgState.z[uid] ? C.F_ZOMBIE : 0; },
  props() { return {}; }, // zombie state rides in the blob flags
};

// ------------------------------------------------------- 7 SIMON SCREAMS ---
// Giant commands every ~6s, 3s to comply. THE LIAR victims see a DIFFERENT
// command (fakeHud.cmdShift) — that synergy is mandatory and sacred.
export const SIMON_COMMANDS = [
  'TOUCH A WALL!',        // 0
  'HUG SOMEBODY!',        // 1
  'GET TO A CORNER!',     // 2
  'SPIN IN A CIRCLE!',    // 3
  'STAND STILL!',         // 4  (intentionally lethal with Lava Feet)
  'GET TO THE MIDDLE!',   // 5
  'TOUCH NOBODY!',        // 6
  'GO FAST!',             // 7
];
M.simon = {
  id: 7, name: 'SIMON SCREAMS', icon: '📣',
  tagline: 'Do what the giant words say. Quickly.',
  setup(sim) {
    sim.mgState = { cmd: -1, cmdEndsAt: 0, nextCmdAt: sim.now + C.INTRO_MS + 2000, prev: -1, track: {} };
  },
  restore(sim) {
    sim.mgState = { cmd: -1, cmdEndsAt: 0, nextCmdAt: sim.now + 2000, prev: -1, track: {} };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    if (s.cmd < 0) {
      if (sim.now >= s.nextCmdAt) {
        do { s.cmd = Math.floor(sim.rand(0, SIMON_COMMANDS.length)); } while (s.cmd === s.prev);
        s.prev = s.cmd;
        s.cmdEndsAt = sim.now + C.SIMON_WINDOW_MS;
        s.track = {};
        for (const b of sim.blobsAlive()) {
          s.track[b.uid] = { touched: false, wall: false, corner: false, mid: false,
                             spin: 0, lastA: null, stillMs: 0, fastMs: 0 };
        }
        sim.event('simon', 0, 0, '' + s.cmd);
      }
      return;
    }
    // live compliance tracking
    for (const b of sim.blobsAlive()) {
      const t = s.track[b.uid];
      if (!t) continue;
      const speed = Math.hypot(b.vx, b.vy);
      if (Math.min(b.x, sim.AW - b.x, b.y, sim.AH - b.y) < b.r + 30) t.wall = true;
      const cornD = Math.min(
        Math.hypot(b.x, b.y), Math.hypot(sim.AW - b.x, b.y),
        Math.hypot(b.x, sim.AH - b.y), Math.hypot(sim.AW - b.x, sim.AH - b.y));
      if (cornD < 110 + b.r) t.corner = true;
      if (Math.hypot(b.x - sim.AW / 2, b.y - sim.AH / 2) < 130 + b.r) t.mid = true;
      if (speed < C.LAVA_STILL_SPEED) t.stillMs += dt * 1000;
      if (speed > 220) t.fastMs += dt * 1000;
      // spin: accumulate INPUT direction rotation
      const inp = (sim.lastEff || {})[b.uid];
      if (inp && Math.hypot(inp.x, inp.y) > 0.3) {
        const a = Math.atan2(inp.y, inp.x);
        if (t.lastA != null) {
          let dA = a - t.lastA;
          while (dA > Math.PI) dA -= Math.PI * 2;
          while (dA < -Math.PI) dA += Math.PI * 2;
          t.spin += dA;
        }
        t.lastA = a;
      }
    }
    if (sim.now >= s.cmdEndsAt) {
      const PASS = {
        0: t => t.wall, 1: t => t.touched, 2: t => t.corner,
        3: t => Math.abs(t.spin) >= C.SIMON_SPIN_RADS,
        4: t => t.stillMs >= 1500, 5: t => t.mid,
        6: t => !t.touched, 7: t => t.fastMs >= 1200,
      };
      let failers = [];
      for (const b of sim.blobsAlive()) {
        const t = s.track[b.uid];
        if (!t) continue;
        if (PASS[s.cmd](t)) {
          sim.addPts(b.uid, C.SIMON_OK_PTS);
        } else {
          sim.addPts(b.uid, -C.SIMON_FAIL_PTS);
          if (!b.fire) {
            b.fire = { until: sim.now + C.FIRE_FATAL_MS, out: sim.now + C.SIMON_BURN_MS, src: null };
            sim.event('ign', b.x, b.y, b.uid);
          }
          failers.push(b.uid);
        }
      }
      sim.event('simonend', 0, 0, '' + failers.length);
      if (failers.length && sim.rand(0, 1) < 0.5) sim.feedSnark('simon', sim.pick(failers));
      s.cmd = -1;
      s.nextCmdAt = sim.now + Math.max(1500, C.SIMON_EVERY_MS - C.SIMON_WINDOW_MS);
    }
  },
  onTouch(sim, a, b) {
    const s = sim.mgState;
    if (s.cmd < 0) return;
    if (s.track[a.uid]) s.track[a.uid].touched = true;
    if (s.track[b.uid]) s.track[b.uid].touched = true;
  },
  props(sim) {
    const s = sim.mgState;
    return s.cmd >= 0 ? { cmd: [s.cmd, s.cmdEndsAt] } : {};
  },
};

// ------------------------------------------------------ 8 TAX COLLECTOR ---
// Coin Goblin economics plus one government employee. The Taxman's hat is
// invisible to everyone for the first 3s after each hop — except to the
// Taxman themselves, via their private node. Undercover taxation.
M.tax = {
  id: 8, name: 'TAX COLLECTOR', icon: '🎩',
  tagline: 'Coins for everyone! Minus applicable fees.',
  setup(sim) {
    const all = [...sim.blobs.keys()];
    const taxman = all.length ? sim.pick(all) : null;
    sim.mgState = {
      coins: [], acc: 0, taxman,
      hopAt: sim.now + C.INTRO_MS + C.TAX_HOP_MS,
      hatAt: sim.now + C.INTRO_MS + C.TAX_UNDERCOVER_MS,
      victimCd: {},
    };
    if (taxman) {
      sim.setPriv(taxman, { taxman: true });
      sim.privateBanner(taxman, '🎩 You are the Taxman. Your hat is invisible for 3 seconds. Go.', 'secret');
    }
  },
  restore(sim, props) {
    sim.mgState = {
      coins: (((props || {}).coins) || []).map(c => ({ x: c[0], y: c[1], big: false })),
      acc: 0, taxman: null, hopAt: sim.now + 1000, hatAt: sim.now, victimCd: {},
    };
  },
  tick(sim, dt) {
    const s = sim.mgState;
    coinRain(sim, s, dt);
    for (const b of sim.blobsAlive()) coinPickups(sim, s, b);
    if (sim.now >= s.hopAt) {
      // the hat hops — silently
      const candidates = [...sim.blobs.keys()].filter(u => u !== s.taxman && sim.isConnected(u));
      if (candidates.length) {
        if (s.taxman) sim.setPriv(s.taxman, { taxman: null });
        s.taxman = sim.pick(candidates);
        s.hatAt = sim.now + C.TAX_UNDERCOVER_MS;
        s.victimCd = {};
        sim.setPriv(s.taxman, { taxman: true });
        sim.privateBanner(s.taxman, '🎩 You are the SECRET Taxman. 3 seconds of anonymity. Collect.', 'secret');
      }
      s.hopAt = sim.now + C.TAX_HOP_MS;
    }
  },
  onTouch(sim, a, b) {
    const s = sim.mgState;
    if (!s.taxman) return;
    let tax = null, mark = null;
    if (a.uid === s.taxman) { tax = a; mark = b; }
    else if (b.uid === s.taxman) { tax = b; mark = a; }
    if (!mark || sim.now < (s.victimCd[mark.uid] || 0)) return;
    s.victimCd[mark.uid] = sim.now + C.TAX_VICTIM_CD_MS;
    const before = Math.round(sim.pts[mark.uid] || 0);
    const taken = Math.min(C.TAX_STEAL_PTS, before);   // can't go below 0
    if (taken <= 0) return;
    sim.addPts(mark.uid, -taken);
    sim.addPts(tax.uid, taken);
    sim.event('tax', mark.x, mark.y, mark.uid);
    if (sim.rand(0, 1) < 0.35) sim.feedSnark('tax', mark.uid);
  },
  onDeath(sim, blob) {
    // a dead Taxman stays the Taxman; he respawns. Death and taxes.
  },
  speedMult(sim, uid) { return sim.mgState.taxman === uid ? C.TAX_SPEED_MULT : 1; },
  flags(sim, uid) {
    const s = sim.mgState;
    // undercover: the hat flag is withheld for the first 3s after a hop
    return (s.taxman === uid && sim.now >= s.hatAt) ? C.F_TAXMAN : 0;
  },
  end(sim) {
    if (sim.mgState.taxman) sim.setPriv(sim.mgState.taxman, { taxman: null });
  },
  props(sim) {
    return { coins: sim.mgState.coins.map(c => [Math.round(c.x), Math.round(c.y), 0]) };
  },
};

// id-indexed list (id === array index — host picks by index, clients render by it)
export const MINIGAMES = [M.koth, M.coin, M.potato, M.chicken, M.lastblob,
                          M.chairs, M.infection, M.simon, M.tax];
