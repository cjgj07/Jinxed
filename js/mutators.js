// ============================================================================
// mutators.js — round mutators (v2). A mutator is a rule change applied to a
// WHOLE round, on top of the minigame and curses. The host rolls one at round
// start (50% none / 50% one, never the same twice in a row) and publishes its
// id in state.mut; clients read it for render-side effects.
//
// Hook shape (all optional, called by host-sim):
//   onRoundStart(sim)   build sim.mutState
//   tick(sim, dt)       every PLAY tick
//   props(sim)          extra fields for state.props (e.g. wind heading)
// Host-side modifiers are queried through sim helpers (speed, bumps, walls,
// curse cadence, arena size) so mutators compose with everything else.
// Render-side mutators (ANONYMOUS, MIRROR WORLD, BLACKOUT DISCO) are pure
// client effects driven by state.mut — physics is untouched.
// ============================================================================
import * as C from './constants.js';

export const MUTATORS = {
  1: {
    mid: 1, name: 'ANONYMOUS', icon: '❓',
    line: 'Which one are you? Good question.',
    // Pure render: every blob identical gray, no names — including yours.
    // Private identity hints (decoy crown, taxman self-hat dot) suppressed
    // in render.js. Wiggle to find yourself. Live, on voice chat.
  },
  2: {
    mid: 2, name: 'BENNY HILL', icon: '🎷',
    line: 'Run. Faster. FASTER.',
    speedMult: C.BENNY_SPEED_MULT,
    // chase-music loop is client-side (audio.js setMusic('benny'))
  },
  3: {
    mid: 3, name: 'BOUNCY CASTLE', icon: '🏰',
    line: 'Physics has left the building.',
    // host-sim: walls ultra-elastic for everyone + bump impulses doubled
    wallRestitution: C.BOUNCY_RESTITUTION,
    bumpMult: C.BOUNCY_BUMP_MULT,
  },
  4: {
    mid: 4, name: 'BLACKOUT DISCO', icon: '🪩',
    line: 'Lights out. Mostly.',
    // Pure render: darkness mask with light holes around blobs + objective.
    // The strobe is derived from the snapshot clock (t % 6000 < 400) so all
    // clients flash in sync with zero extra state.
  },
  5: {
    mid: 5, name: 'CURSE FRENZY', icon: '☕',
    line: 'The roulette has had too much coffee.',
    // host-sim: curse gap 4–5s, per-player curse cap 3 (curseGap/curseCap)
  },
  6: {
    mid: 6, name: 'GALE WARNING', icon: '🌪',
    line: "Today's forecast: nonsense.",
    onRoundStart(sim) {
      sim.mutState.windA = sim.rand(0, Math.PI * 2);
      sim.mutState.windNext = sim.now + C.GALE_ROTATE_MS;
    },
    tick(sim) {
      if (sim.now >= sim.mutState.windNext) {
        sim.mutState.windNext = sim.now + C.GALE_ROTATE_MS;
        sim.mutState.windA = sim.rand(0, Math.PI * 2);
        sim.event('gust', 0, 0);
      }
    },
    // wind force itself is applied in host-sim integrate() (gathers from here)
    props(sim) { return { wind: Math.round(sim.mutState.windA * 100) }; },
  },
  7: {
    mid: 7, name: 'MIRROR WORLD', icon: '🪞',
    line: 'Everything is fine. Everything is backwards.',
    // Pure render: horizontal flip of the whole arena layer (render.js).
    // Physics and controls unchanged — that IS the mutator.
  },
  8: {
    mid: 8, name: 'TINY ARENA', icon: '🤏',
    line: 'Budget cuts.',
    arenaScale: C.TINY_ARENA_SCALE,
    // host-sim shrinks sim.AW/AH for the round; minigames and walls follow.
  },
};

export const MUTATOR_IDS = Object.keys(MUTATORS).map(Number);
