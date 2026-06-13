// ============================================================================
// curses.js — the 9 curses. Pure definitions + logic hooks; the host sim
// (host-sim.js) owns the instances and calls these hooks every tick.
//
// Visibility tiers:
//   'public' — everyone gets the roulette wheel + a named banner, and the
//              curse id is published in state.pc so an icon orbits the blob.
//   'anon'   — announced publicly but WITHOUT naming the victim (Decoy Swarm).
//   'secret' — only the victim is told, through /private/{uid}. Everyone else
//              sees a vague toast. NEVER appears in the shared state blob.
//   'hidden' — NOBODY is told, not even the victim (Body Snatcher).
//
// An instance looks like { cid, uid, endsAt, data:{} }. Hooks may use the
// sim API: blob(uid), blobsAlive(), rand, pick, now, igniteBlob, toast,
// privateBanner, setPriv, addDecoys, clearDecoys, endCurse, playerName, mgId.
// ============================================================================
import * as C from './constants.js';

export const CURSES = {
  1: {
    cid: 1, name: 'LAVA FEET', icon: '🔥', tier: 'public', dur: 12000,
    blurb: 'stand still for 2 seconds and you IGNITE',
    onApply(sim, c) { c.data.slowMs = 0; return true; },
    onTick(sim, c, dt) {
      const b = sim.blob(c.uid);
      if (!b || b.dead) { c.data.slowMs = 0; return; }
      const speed = Math.hypot(b.vx, b.vy);
      if (speed < C.LAVA_STILL_SPEED) {
        c.data.slowMs += dt * 1000;
        if (c.data.slowMs >= C.LAVA_STILL_MS && !b.fire) {
          // pass the instance itself: the fire dies if this curse expires
          sim.igniteBlob(b, c);
          sim.feedSnark('still', c.uid);
        }
      } else {
        c.data.slowMs = Math.max(0, c.data.slowMs - dt * 2500); // fuse cools fast
      }
      // 0..100 fuse progress, published in state.pc so EVERYONE sees the
      // shrinking telegraph ring (it's a PUBLIC curse).
      c.pub = Math.round(100 * Math.min(1, c.data.slowMs / C.LAVA_STILL_MS));
    },
  },

  2: {
    cid: 2, name: 'MOONWALKER', icon: '🌙', tier: 'secret', dur: 12000,
    blurb: 'wiggle indecisively and your controls invert',
    victimBanner: "You've been secretly jinxed: 🌙 MOONWALKER. Wiggle and you'll regret it. Tell no one.",
    onApply(sim, c) { c.data = { lastSx: 0, lastSy: 0, revs: [], invertUntil: 0 }; return true; },
    // Watches the victim's RAW input stream for frantic reversals; 4+ within
    // 1.5s flips their controls for 5s. Can re-trigger.
    transformInput(sim, c, inp) {
      const d = c.data, now = sim.now;
      const sx = Math.sign(inp.x), sy = Math.sign(inp.y);
      if ((sx !== 0 && d.lastSx !== 0 && sx !== d.lastSx) ||
          (sy !== 0 && d.lastSy !== 0 && sy !== d.lastSy)) d.revs.push(now);
      if (sx !== 0) d.lastSx = sx;
      if (sy !== 0) d.lastSy = sy;
      d.revs = d.revs.filter(t => now - t < C.MOON_WINDOW_MS);
      if (d.revs.length >= C.MOON_WIGGLES && now > d.invertUntil) {
        d.invertUntil = now + C.MOON_INVERT_MS;
        d.revs = [];
        sim.privateBanner(c.uid, '🌙 MOONWALKER ENGAGED. Good luck.', 'secret');
      }
      return now < d.invertUntil ? { x: -inp.x, y: -inp.y } : inp;
    },
  },

  3: {
    cid: 3, name: 'YEET HANDS', icon: '🖐', tier: 'public', dur: 10000,
    blurb: 'everything they touch gets LAUNCHED',
    onApply(sim, c) { c.data.cdUntil = 0; return true; },
    // collision side handled in host-sim resolveTouch(): launch at YEET_FORCE
    // with wall bounce, mild recoil for the victim, YEET_COOLDOWN_MS gate.
  },

  4: {
    cid: 4, name: 'BODY SNATCHER', icon: '👻', tier: 'hidden', dur: 10000,
    blurb: 'two players silently swap controls',
    onApply(sim, c) {
      // need a partner who is alive, connected, and not already in a swap
      const taken = new Set();
      for (const o of sim.activeCurses()) if (o.cid === 4 && o !== c) {
        taken.add(o.uid); taken.add(o.data.partner);
      }
      const candidates = sim.blobsAlive().filter(b =>
        b.uid !== c.uid && !taken.has(b.uid) && sim.isConnected(b.uid));
      if (!candidates.length) return false;        // fizzle silently
      c.data.partner = sim.pick(candidates).uid;
      return true;
    },
    onTick(sim, c) {
      // end cleanly if the partner vanishes or disconnects mid-swap
      const p = sim.blob(c.data.partner);
      if (!p || !sim.isConnected(c.data.partner)) sim.endCurse(c, true);
    },
    onTransfer(sim, c, fromUid, toUid) {
      // VOODOO handed the swap to the swap-partner: that's just... normal
      // controls again. End it quietly rather than divide by zero.
      if (c.data.partner === toUid) sim.endCurse(c, true);
    },
    onEnd(sim, c, fizzled) {
      if (fizzled) return; // partner vanished: no payoff banner, just stop
      sim.toast(`🔁 ${sim.playerName(c.uid)} and ${sim.playerName(c.data.partner)} were body-snatched!`, 'reveal');
    },
  },

  5: {
    cid: 5, name: 'THE LIAR', icon: '📜', tier: 'secret', dur: 10000,
    blurb: 'their HUD lies to them',
    noVictimBanner: true, // inverted secrecy: the VICTIM is the one not told
    onApply(sim, c) {
      const fake = { until: c.endsAt };
      if (sim.mgId === 0) {                 // King of the Hill: fake hill 150u away
        const a = sim.rand(0, Math.PI * 2);
        fake.hx = Math.round(Math.cos(a) * C.LIAR_HILL_OFFSET);
        fake.hy = Math.round(Math.sin(a) * C.LIAR_HILL_OFFSET);
      } else if (sim.mgId === 1 || sim.mgId === 8) { // Coin Goblin / Tax Collector: doubled counter
        fake.mul = 2;
      } else if (sim.mgId === 7) {          // SIMON SCREAMS: they see a DIFFERENT command
        fake.cmdShift = 1 + Math.floor(sim.rand(0, 6));
      } else {                              // elsewhere: lie about the objective
        fake.tag = sim.fakeTagline();
      }
      c.data.fake = fake;
      sim.setPriv(c.uid, { fakeHud: fake });
      return true;
    },
    onTransfer(sim, c, fromUid, toUid) {    // VOODOO: the lies move with the curse
      sim.setPriv(fromUid, { fakeHud: null });
      sim.setPriv(toUid, { fakeHud: c.data.fake });
    },
    onEnd(sim, c) {
      sim.setPriv(c.uid, { fakeHud: null });
      sim.privateBanner(c.uid, '📜 THE LIAR: nothing you saw was real.', 'reveal');
    },
  },

  6: {
    cid: 6, name: 'MAGNET BUTT', icon: '🧲', tier: 'secret', dur: 10000,
    blurb: 'irresistibly drawn to the nearest blob',
    victimBanner: "You've been secretly jinxed: 🧲 MAGNET BUTT. You are now very clingy. Tell no one.",
    onTick(sim, c, dt) {
      const b = sim.blob(c.uid);
      if (!b || b.dead) return;
      let best = null, bd = Infinity;
      for (const o of sim.blobsAlive()) {
        if (o.uid === c.uid) continue;
        const d = Math.hypot(o.x - b.x, o.y - b.y);
        if (d < bd) { bd = d; best = o; }
      }
      if (best && bd > 1) {
        const f = C.ACCEL * C.MAGNET_PULL * dt;
        b.vx += (best.x - b.x) / bd * f;
        b.vy += (best.y - b.y) / bd * f;
      }
    },
  },

  7: {
    cid: 7, name: 'DECOY SWARM', icon: '👯', tier: 'anon', dur: 12000,
    blurb: 'somebody just multiplied',
    onApply(sim, c) {
      sim.addDecoys(c.uid, C.DECOY_COUNT);
      // tiny crown dot so the victim can find their REAL blob
      sim.setPriv(c.uid, { decoyCrown: true });
      return true;
    },
    onTransfer(sim, c, fromUid, toUid) {    // VOODOO: the swarm re-disguises
      sim.clearDecoys(fromUid);
      sim.addDecoys(toUid, C.DECOY_COUNT);
      sim.setPriv(fromUid, { decoyCrown: null });
      sim.setPriv(toUid, { decoyCrown: true });
    },
    onEnd(sim, c) {
      sim.clearDecoys(c.uid);
      sim.setPriv(c.uid, { decoyCrown: null });
    },
  },

  8: {
    cid: 8, name: 'HELIUM', icon: '🎈', tier: 'public', dur: 8000,
    blurb: 'uncontrollable pinball mode',
    onApply(sim, c) { c.data.nextHop = 0; return true; },
    onTick(sim, c) {
      const b = sim.blob(c.uid);
      if (!b || b.dead) return;
      b.bouncyUntil = sim.now + 200; // bouncy walls while cursed
      if (sim.now >= c.data.nextHop) {
        c.data.nextHop = sim.now + C.HELIUM_PERIOD_MS;
        const sp = Math.hypot(b.vx, b.vy);
        const a = sp > 30 ? Math.atan2(b.vy, b.vx) + sim.rand(-0.5, 0.5)
                          : sim.rand(0, Math.PI * 2);
        const v = C.MAX_SPEED * C.HELIUM_SPEED_MULT;
        b.vx = Math.cos(a) * v; b.vy = Math.sin(a) * v;
        b.launchUntil = sim.now + C.HELIUM_PERIOD_MS;
      }
    },
  },

  9: {
    cid: 9, name: 'GREASED', icon: '🧈', tier: 'secret', dur: 12000,
    blurb: 'ice physics. zero grip.',
    victimBanner: "You've been secretly jinxed: 🧈 GREASED. Hope you like ice skating. Tell no one.",
    // friction multiplier applied in host-sim integrate()
  },

  // ==========================================================================
  // v2 — CHAOS EXPANSION curses (10..17)
  // ==========================================================================

  10: {
    cid: 10, name: 'PHANTOM', icon: '👤', tier: 'secret', dur: C.PHANTOM_DUR_MS,
    blurb: 'invisible — to themselves only',
    victimBanner: "You've been secretly jinxed: 👤 PHANTOM. You are invisible. To yourself. Good luck out there.",
    // Render-side: the victim's own client hides their blob + name tag via
    // /private/{uid}/phantom. Everyone else sees them perfectly normally.
    // A faint shimmer outline appears to them for the final 2s.
    onApply(sim, c) {
      sim.setPriv(c.uid, { phantom: { until: c.endsAt } });
      return true;
    },
    onTransfer(sim, c, fromUid, toUid) {
      sim.setPriv(fromUid, { phantom: null });
      sim.setPriv(toUid, { phantom: { until: c.endsAt } });
    },
    onEnd(sim, c) {
      sim.setPriv(c.uid, { phantom: null });
      sim.privateBanner(c.uid, '👤 You rematerialize. You were there the whole time.', 'reveal');
    },
  },

  11: {
    cid: 11, name: 'VOODOO', icon: '🪄', tier: 'secret', dur: C.VOODOO_DUR_MS,
    blurb: 'their touch transfers ALL their curses',
    victimBanner: "You've been secretly jinxed: 🪄 VOODOO. Touch someone to hand them ALL your curses. Including this one.",
    // Transfer logic lives in host-sim.voodooTouch() (called from
    // resolveTouch): every active curse on the carrier moves to the toucher
    // — including VOODOO itself, timers intact. Curse hot potato.
    onApply(sim, c) { c.data.cdUntil = 0; return true; },
  },

  12: {
    cid: 12, name: 'DRUNK', icon: '🍺', tier: 'secret', dur: C.DRUNK_DUR_MS,
    blurb: 'inputs on a 0.6s delay, plus the wobbles',
    victimBanner: "You've been secretly jinxed: 🍺 DRUNK. Your hands are 0.6 seconds behind your brain.",
    onApply(sim, c) { c.data.q = []; return true; },
    transformInput(sim, c, inp) {
      // queue raw inputs, play them back DRUNK_DELAY_MS late
      const q = c.data.q;
      q.push({ t: sim.now, x: inp.x, y: inp.y });
      let out = { x: 0, y: 0 };
      while (q.length && q[0].t <= sim.now - C.DRUNK_DELAY_MS) out = q.shift();
      return { x: out.x, y: out.y };
    },
    onTick(sim, c, dt) {
      const b = sim.blob(c.uid);
      if (!b || b.dead) return;
      // slow sinusoidal drift — the floor is a boat
      const f = C.ACCEL * C.DRUNK_DRIFT * dt;
      b.vx += Math.cos(sim.now / 450) * f;
      b.vy += Math.sin(sim.now / 620) * f;
    },
  },

  13: {
    cid: 13, name: 'UPSIDE DOWN', icon: '🙃', tier: 'secret', dur: C.FLIP_DUR_MS,
    blurb: 'their view rotates 180°',
    victimBanner: "You've been secretly jinxed: 🙃 UPSIDE DOWN. Your controls are fine. That's the problem.",
    // Render-side: victim's client rotates the arena 180° via
    // /private/{uid}/flip. Controls unchanged. HUD stays upright.
    onApply(sim, c) {
      sim.setPriv(c.uid, { flip: { until: c.endsAt } });
      return true;
    },
    onTransfer(sim, c, fromUid, toUid) {
      sim.setPriv(fromUid, { flip: null });
      sim.setPriv(toUid, { flip: { until: c.endsAt } });
    },
    onEnd(sim, c) { sim.setPriv(c.uid, { flip: null }); },
  },

  14: {
    cid: 14, name: 'GIGANTIC', icon: '🦣', tier: 'public', dur: C.GIGANTIC_DUR_MS,
    blurb: 'too big to hide, too slow to flee',
    // host-sim aggregates these multipliers per blob each tick:
    rMult: C.GIGANTIC_R_MULT,
    speedMult: C.GIGANTIC_SPEED_MULT,
    bumpOut: C.GIGANTIC_BUMP_MULT,   // their bumps knock others 1.5× harder
    // render keeps the EYES normal size, which reads as panic. intentional.
  },

  15: {
    cid: 15, name: 'TEENY', icon: '🐜', tier: 'public', dur: C.TEENY_DUR_MS,
    blurb: 'smol. fast. ballistic.',
    rMult: C.TEENY_R_MULT,
    speedMult: C.TEENY_SPEED_MULT,
    bumpOut: C.TEENY_BUMP_OUT,       // their bumps do almost nothing
    launchIn: C.TEENY_LAUNCH_IN,     // they get launched 1.5× farther
  },

  16: {
    cid: 16, name: 'SOULBOUND', icon: '⛓', tier: 'public', dur: C.SOUL_DUR_MS,
    blurb: 'tethered to a friend. "friend."',
    onApply(sim, c) {
      const candidates = sim.blobsAlive().filter(b =>
        b.uid !== c.uid && sim.isConnected(b.uid));
      if (!candidates.length) return false;   // fizzle: nobody to bind to
      c.data.partner = sim.pick(candidates).uid;
      c.data.banner2At = sim.now + 2600;      // after the roulette wheel lands
      return true;
    },
    onTick(sim, c, dt) {
      const a = sim.blob(c.uid), b = sim.blob(c.data.partner);
      if (c.data.banner2At && sim.now >= c.data.banner2At) {
        c.data.banner2At = 0;
        sim.toast(`⛓ ${sim.playerName(c.uid)} and ${sim.playerName(c.data.partner)} are SOULBOUND.`, 'curse');
      }
      // either dies (or vanishes) -> rope snaps with a twang
      if (!a || !b || a.dead || b.dead || !sim.isConnected(c.data.partner)) {
        if (a || b) sim.event('twang', (a || b).x, (a || b).y);
        sim.endCurse(c, true);
        return;
      }
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
      if (d > C.SOUL_SLACK) {
        const f = (d - C.SOUL_SLACK) * C.SOUL_SPRING * dt;
        const nx = dx / d, ny = dy / d;
        a.vx += nx * f; a.vy += ny * f;
        b.vx -= nx * f; b.vy -= ny * f;
      }
    },
    onTransfer(sim, c, fromUid, toUid) {
      // VOODOO re-tethers the new carrier to a fresh random partner
      const candidates = sim.blobsAlive().filter(b =>
        b.uid !== toUid && sim.isConnected(b.uid));
      if (!candidates.length) { sim.endCurse(c, true); return; }
      c.data.partner = sim.pick(candidates).uid;
      c.data.banner2At = sim.now + 800;
    },
    // rope rendering: host publishes props.rope from active instances
  },

  17: {
    cid: 17, name: 'NARCOLEPSY', icon: '😴', tier: 'public', dur: C.NARCO_DUR_MS,
    blurb: 'falls asleep at the worst times',
    onApply(sim, c) {
      c.data.nextSleep = sim.now + sim.rand(C.NARCO_GAP_MIN_MS, C.NARCO_GAP_MAX_MS);
      return true;
    },
    onTick(sim, c) {
      const b = sim.blob(c.uid);
      if (!b || b.dead) return;
      if (sim.now >= c.data.nextSleep) {
        c.data.nextSleep = sim.now + C.NARCO_SLEEP_MS +
          sim.rand(C.NARCO_GAP_MIN_MS, C.NARCO_GAP_MAX_MS);
        b.sleepUntil = sim.now + C.NARCO_SLEEP_MS;   // momentum is kept — they
        sim.event('snore', b.x, b.y, b.uid);          // can nap mid-flight
        sim.feedSnark('sleep', c.uid);
      }
    },
    transformInput(sim, c, inp) {
      const b = sim.blob(c.uid);
      return (b && sim.now < (b.sleepUntil || 0)) ? { x: 0, y: 0 } : inp;
    },
  },
};

export const CURSE_IDS = Object.keys(CURSES).map(Number);
