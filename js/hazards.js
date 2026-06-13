// ============================================================================
// hazards.js — arena hazards (v2). Independent of minigame and mutator: each
// round the host rolls 0–2 of these (40/40/20) and simulates them inside the
// normal tick. They ride in state.props.hz and are drawn procedurally.
//
// Hook shape:
//   setup(sim, hz)        place the hazard (respects sim.hazardArea())
//   restore(sim, hz, p)   host-migration: rebuild from the published props
//   tick(sim, hz, dt)     every PLAY tick
//   props(sim, hz)        compact object for the snapshot ({h: hid, ...})
//   blockedAt(hz, x,y,r)  true if (x,y) is a bad spot for chairs etc.
//
// An instance is { hid, ...state }, stored in sim.hazards[].
// ============================================================================
import * as C from './constants.js';

export const HAZARDS = {

  // ----------------------------------------------------- 1 ROOMBA OF DOOM --
  // Flat gray disc with a taped-on kitchen knife. Slowly patrols, locking
  // onto the nearest blob every few seconds. Touch = hard launch + 1s
  // NON-lethal ignite (lethal only if stacked with other fire). It bonks
  // walls, turns, and yes — it can use portals.
  1: {
    hid: 1, name: 'ROOMBA OF DOOM',
    setup(sim, hz) {
      const a = sim.hazardArea();
      hz.x = sim.rand(a.x0, a.x1); hz.y = sim.rand(a.y0, a.y1);
      hz.a = sim.rand(0, Math.PI * 2);
      hz.nextLock = 0; hz.target = null; hz.cd = {}; hz.nextHum = 0;
    },
    restore(sim, hz, p) {
      hz.x = p.x; hz.y = p.y; hz.a = (p.a || 0) / 10;
      hz.nextLock = 0; hz.target = null; hz.cd = {}; hz.nextHum = 0;
    },
    tick(sim, hz, dt) {
      if (sim.now >= hz.nextLock) {
        hz.nextLock = sim.now + sim.rand(C.ROOMBA_LOCK_MIN_MS, C.ROOMBA_LOCK_MAX_MS);
        let best = null, bd = Infinity;
        for (const b of sim.blobsAlive()) {
          const d = Math.hypot(b.x - hz.x, b.y - hz.y);
          if (d < bd) { bd = d; best = b; }
        }
        hz.target = best ? best.uid : null;
      }
      const t = hz.target ? sim.blob(hz.target) : null;
      if (t && !t.dead) {
        // steer gently toward the victim — menacing, not precise
        const want = Math.atan2(t.y - hz.y, t.x - hz.x);
        let dA = want - hz.a;
        while (dA > Math.PI) dA -= Math.PI * 2;
        while (dA < -Math.PI) dA += Math.PI * 2;
        hz.a += Math.max(-2.2 * dt, Math.min(2.2 * dt, dA));
      }
      const sp = C.MAX_SPEED * C.ROOMBA_SPEED;
      hz.x += Math.cos(hz.a) * sp * dt;
      hz.y += Math.sin(hz.a) * sp * dt;
      // wall bonk -> turn
      const r = C.ROOMBA_R;
      let bonk = false;
      if (hz.x < r) { hz.x = r; hz.a = Math.PI - hz.a; bonk = true; }
      if (hz.x > sim.AW - r) { hz.x = sim.AW - r; hz.a = Math.PI - hz.a; bonk = true; }
      if (hz.y < r) { hz.y = r; hz.a = -hz.a; bonk = true; }
      if (hz.y > sim.AH - r) { hz.y = sim.AH - r; hz.a = -hz.a; bonk = true; }
      if (bonk) sim.event('clunk', hz.x, hz.y);
      if (sim.now >= hz.nextHum) { hz.nextHum = sim.now + 1400; sim.event('hum', hz.x, hz.y); }
      // knife the blobs
      for (const b of sim.blobsAlive()) {
        if (sim.now < (hz.cd[b.uid] || 0)) continue;
        const d = Math.hypot(b.x - hz.x, b.y - hz.y);
        if (d < r + b.r) {
          hz.cd[b.uid] = sim.now + 800;
          const nx = (b.x - hz.x) / (d || 1), ny = (b.y - hz.y) / (d || 1);
          b.vx = nx * C.ROOMBA_LAUNCH; b.vy = ny * C.ROOMBA_LAUNCH;
          b.launchUntil = sim.now + 1200;
          if (!b.fire) {
            // brief, self-extinguishing burn (fire.out) — only deadly stacked
            b.fire = { until: sim.now + C.FIRE_FATAL_MS, out: sim.now + C.ROOMBA_BURN_MS, src: null };
            sim.event('ign', b.x, b.y, b.uid);
          }
          sim.event('roomba', b.x, b.y, b.uid);
          sim.feedSnark('roomba', b.uid);
        }
      }
    },
    props(sim, hz) { return { h: 1, x: Math.round(hz.x), y: Math.round(hz.y), a: Math.round(hz.a * 10) }; },
    blockedAt(hz, x, y, r) { return Math.hypot(x - hz.x, y - hz.y) < r + C.ROOMBA_R + 20; },
  },

  // ------------------------------------------------------------ 2 GEYSERS --
  // 3 fixed vents. Bubble telegraph 1.5s, erupt 0.5s, launch anyone on top
  // in a random direction. Unsynchronized 4–7s cycles.
  2: {
    hid: 2, name: 'GEYSERS',
    setup(sim, hz) {
      const a = sim.hazardArea();
      hz.vents = [];
      for (let i = 0; i < C.GEYSER_COUNT; i++) {
        hz.vents.push({
          x: sim.rand(a.x0, a.x1), y: sim.rand(a.y0, a.y1),
          phase: 0, nextAt: sim.now + sim.rand(C.GEYSER_IDLE_MIN_MS, C.GEYSER_IDLE_MAX_MS),
        });
      }
    },
    restore(sim, hz, p) {
      hz.vents = (p.v || []).map(v => ({
        x: v[0], y: v[1], phase: 0,
        nextAt: sim.now + sim.rand(C.GEYSER_IDLE_MIN_MS, C.GEYSER_IDLE_MAX_MS),
      }));
    },
    tick(sim, hz) {
      for (const v of hz.vents) {
        if (sim.now < v.nextAt) continue;
        if (v.phase === 0) {              // idle -> telegraph
          v.phase = 1; v.nextAt = sim.now + C.GEYSER_TELEGRAPH_MS;
        } else if (v.phase === 1) {       // telegraph -> ERUPT
          v.phase = 2; v.nextAt = sim.now + C.GEYSER_ERUPT_MS;
          sim.event('geyser', v.x, v.y);
          for (const b of sim.blobsAlive()) {
            if (Math.hypot(b.x - v.x, b.y - v.y) < C.GEYSER_R + b.r) {
              const a = sim.rand(0, Math.PI * 2);
              b.vx = Math.cos(a) * C.GEYSER_LAUNCH; b.vy = Math.sin(a) * C.GEYSER_LAUNCH;
              b.launchUntil = sim.now + 1200;
              sim.feedSnark('geyser', b.uid);
            }
          }
        } else {                          // erupt -> idle
          v.phase = 0; v.nextAt = sim.now + sim.rand(C.GEYSER_IDLE_MIN_MS, C.GEYSER_IDLE_MAX_MS);
        }
      }
    },
    props(sim, hz) {
      return { h: 2, v: hz.vents.map(v => [Math.round(v.x), Math.round(v.y), v.phase]) };
    },
    blockedAt(hz, x, y, r) {
      return hz.vents.some(v => Math.hypot(x - v.x, y - v.y) < r + C.GEYSER_R + 12);
    },
  },

  // ------------------------------------------------------------ 3 PORTALS --
  // One pair of swirling discs. Momentum preserved, 1s per-traveler cooldown.
  // Blobs, the loose chicken, and the Roomba all use them. The Roomba
  // emerging from a portal IS the content.
  3: {
    hid: 3, name: 'PORTALS',
    setup(sim, hz) {
      const a = sim.hazardArea();
      hz.ax = sim.rand(a.x0, a.x1); hz.ay = sim.rand(a.y0, a.y1);
      // far-ish apart or there's no joke
      do {
        hz.bx = sim.rand(a.x0, a.x1); hz.by = sim.rand(a.y0, a.y1);
      } while (Math.hypot(hz.bx - hz.ax, hz.by - hz.ay) < 320 && (a.x1 - a.x0) > 360);
      hz.cd = {};
    },
    restore(sim, hz, p) {
      hz.ax = p.a[0]; hz.ay = p.a[1]; hz.bx = p.b[0]; hz.by = p.b[1]; hz.cd = {};
    },
    tick(sim, hz) {
      const tryPort = (thing, key, r) => {
        if (sim.now < (hz.cd[key] || 0)) return;
        const ends = [[hz.ax, hz.ay, hz.bx, hz.by], [hz.bx, hz.by, hz.ax, hz.ay]];
        for (const [ex, ey, ox, oy] of ends) {
          if (Math.hypot(thing.x - ex, thing.y - ey) < C.PORTAL_R + r * 0.5) {
            const sp = Math.hypot(thing.vx || 0, thing.vy || 0) || 1;
            const nx = (thing.vx || 0) / sp, ny = (thing.vy || 0) / sp;
            thing.x = ox + nx * (C.PORTAL_R + r + 6);
            thing.y = oy + ny * (C.PORTAL_R + r + 6);
            hz.cd[key] = sim.now + C.PORTAL_CD_MS;
            sim.event('portal', ox, oy);
            return;
          }
        }
      };
      for (const b of sim.blobsAlive()) tryPort(b, b.uid, b.r);
      // the loose chicken (Chicken Thief only)
      if (sim.mgId === 3 && sim.mgState && !sim.mgState.holder) {
        const s = sim.mgState;
        const ch = { x: s.cx, y: s.cy, vx: s.cvx, vy: s.cvy };
        tryPort(ch, '@chicken', 14);
        s.cx = ch.x; s.cy = ch.y;
      }
      // the Roomba (yes, really)
      for (const other of sim.hazards) {
        if (other.hid === 1) {
          const rb = { x: other.x, y: other.y, vx: Math.cos(other.a), vy: Math.sin(other.a) };
          tryPort(rb, '@roomba', C.ROOMBA_R);
          other.x = rb.x; other.y = rb.y;
        }
      }
    },
    props(sim, hz) {
      return { h: 3, a: [Math.round(hz.ax), Math.round(hz.ay)], b: [Math.round(hz.bx), Math.round(hz.by)] };
    },
    blockedAt(hz, x, y, r) {
      return Math.hypot(x - hz.ax, y - hz.ay) < r + C.PORTAL_R + 12 ||
             Math.hypot(x - hz.bx, y - hz.by) < r + C.PORTAL_R + 12;
    },
  },

  // ---------------------------------------------------------- 4 CONVEYORS --
  // 2–3 striped floor strips with a constant drift force along their arrows.
  // Arrows flip every 10s with a clunk.
  4: {
    hid: 4, name: 'CONVEYORS',
    setup(sim, hz) {
      const n = 2 + (sim.rand(0, 1) < 0.5 ? 0 : 1);
      hz.strips = [];
      for (let i = 0; i < n; i++) {
        const horiz = sim.rand(0, 1) < 0.5;
        const w = horiz ? sim.rand(sim.AW * 0.4, sim.AW * 0.7) : 90;
        const h = horiz ? 90 : sim.rand(sim.AH * 0.4, sim.AH * 0.7);
        hz.strips.push({
          x: sim.rand(20, sim.AW - w - 20), y: sim.rand(20, sim.AH - h - 20),
          w, h, dir: horiz ? (sim.rand(0, 1) < 0.5 ? 0 : 2) : (sim.rand(0, 1) < 0.5 ? 1 : 3),
        });
      }
      hz.nextFlip = sim.now + C.CONVEYOR_FLIP_MS;
    },
    restore(sim, hz, p) {
      hz.strips = (p.s || []).map(s => ({ x: s[0], y: s[1], w: s[2], h: s[3], dir: s[4] }));
      hz.nextFlip = sim.now + C.CONVEYOR_FLIP_MS;
    },
    tick(sim, hz, dt) {
      if (sim.now >= hz.nextFlip) {
        hz.nextFlip = sim.now + C.CONVEYOR_FLIP_MS;
        for (const s of hz.strips) s.dir = (s.dir + 2) % 4;
        sim.event('clunk', sim.AW / 2, sim.AH / 2);
      }
      const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
      const f = C.ACCEL * C.CONVEYOR_FORCE * dt;
      for (const b of sim.blobsAlive()) {
        for (const s of hz.strips) {
          if (b.x > s.x && b.x < s.x + s.w && b.y > s.y && b.y < s.y + s.h) {
            b.vx += DIRS[s.dir][0] * f; b.vy += DIRS[s.dir][1] * f;
          }
        }
      }
    },
    props(sim, hz) {
      return { h: 4, s: hz.strips.map(s => [Math.round(s.x), Math.round(s.y), Math.round(s.w), Math.round(s.h), s.dir]) };
    },
    blockedAt() { return false; }, // chairs on conveyors are funny, keep them
  },

  // ------------------------------------------------------- 5 ANVIL WEATHER --
  // Shadow appears under a random blob, grows 1.4s, anvil slams: direct hit
  // = squashed flat (death; render shows a flat decal 1s before the pop),
  // near miss = shockwave shove. Anvils rest as obstacles 5s, then fade.
  5: {
    hid: 5, name: 'ANVIL WEATHER',
    setup(sim, hz) {
      hz.shadows = []; hz.anvils = [];
      hz.nextAt = sim.now + sim.rand(C.ANVIL_GAP_MIN_MS, C.ANVIL_GAP_MAX_MS);
    },
    restore(sim, hz, p) {
      hz.shadows = []; hz.anvils = (p.an || []).map(a => ({ x: a[0], y: a[1], until: sim.now + 3000 }));
      hz.nextAt = sim.now + sim.rand(C.ANVIL_GAP_MIN_MS, C.ANVIL_GAP_MAX_MS);
    },
    tick(sim, hz, dt) {
      if (sim.now >= hz.nextAt) {
        hz.nextAt = sim.now + sim.rand(C.ANVIL_GAP_MIN_MS, C.ANVIL_GAP_MAX_MS);
        const targets = sim.blobsAlive();
        if (targets.length) {
          const t = sim.pick(targets);
          hz.shadows.push({ x: t.x, y: t.y, at: sim.now });
          sim.event('anvilwarn', t.x, t.y);
        }
      }
      for (let i = hz.shadows.length - 1; i >= 0; i--) {
        const sh = hz.shadows[i];
        if (sim.now - sh.at < C.ANVIL_GROW_MS) continue;
        // SLAM
        hz.shadows.splice(i, 1);
        hz.anvils.push({ x: sh.x, y: sh.y, until: sim.now + C.ANVIL_REST_MS });
        sim.event('anvil', sh.x, sh.y);
        for (const b of sim.blobsAlive()) {
          const d = Math.hypot(b.x - sh.x, b.y - sh.y);
          if (d < C.ANVIL_HIT_R && sim.now >= b.invulnUntil) {
            sim.event('flat', b.x, b.y, b.uid);  // comically flat decal (client)
            sim.feedSnark('anvil', b.uid);
            sim.kill(b, 'anvil');
          } else if (d < C.ANVIL_SHOCK_R) {
            const nx = (b.x - sh.x) / (d || 1), ny = (b.y - sh.y) / (d || 1);
            b.vx += nx * C.ANVIL_SHOVE; b.vy += ny * C.ANVIL_SHOVE;
            b.launchUntil = sim.now + 600;
          }
        }
      }
      // resting anvils are solid obstacles
      for (let i = hz.anvils.length - 1; i >= 0; i--) {
        const a = hz.anvils[i];
        if (sim.now >= a.until) { hz.anvils.splice(i, 1); continue; }
        for (const b of sim.blobsAlive()) {
          const d = Math.hypot(b.x - a.x, b.y - a.y), min = C.ANVIL_R + b.r;
          if (d < min && d > 0.001) {
            const nx = (b.x - a.x) / d, ny = (b.y - a.y) / d;
            b.x = a.x + nx * min; b.y = a.y + ny * min;
          }
        }
      }
    },
    props(sim, hz) {
      const o = { h: 5 };
      if (hz.shadows.length) o.sh = hz.shadows.map(s =>
        [Math.round(s.x), Math.round(s.y), Math.round(100 * Math.min(1, (sim.now - s.at) / C.ANVIL_GROW_MS))]);
      if (hz.anvils.length) o.an = hz.anvils.map(a => [Math.round(a.x), Math.round(a.y)]);
      return o;
    },
    blockedAt(hz, x, y, r) {
      return hz.anvils.some(a => Math.hypot(x - a.x, y - a.y) < r + C.ANVIL_R + 12);
    },
  },
};

export const HAZARD_IDS = Object.keys(HAZARDS).map(Number);
