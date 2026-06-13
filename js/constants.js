// ============================================================================
// JINXED! — constants.js
// EVERY tunable gameplay number lives here. Tweak freely, refresh, play.
// Distances are in arena units (the arena is 1280x720 units), times in ms
// unless the name says otherwise, speeds in units/second.
// ============================================================================

// ---------------------------------------------------------------- network ---
export const TICK_HZ = 30;              // host simulation rate (local)
export const SNAPSHOT_EVERY = 3;        // publish every Nth tick => 10 Hz to RTDB
export const RENDER_DELAY_MS = 200;     // clients render this far behind newest snapshot
export const HOST_RENDER_DELAY_MS = 80; // host renders its own (30 Hz) snapshots with less delay
export const EXTRAPOLATE_MAX_MS = 250;  // how long we dead-reckon past the last snapshot
export const INPUT_SEND_MIN_MS = 100;   // max ~10 input writes/sec per client
export const INPUT_DIRS = 16;           // joystick angle quantization (writes only on change)

export const HEARTBEAT_MS = 10000;      // players/{uid}/lastSeen refresh
export const ACTIVITY_BUMP_MS = 5000;   // host bumps meta/lastActivity
export const ROOM_INDEX_BUMP_MS = 30000;// host bumps /roomIndex/{code}
export const HOST_CLAIM_GRACE_MS = 2000;// wait before trying to claim a dead host's seat
export const FREEZE_DESPAWN_MS = 5000;  // disconnected blob freezes this long, then despawns
export const PRUNE_DISCONNECTED_MS = 60000; // host deletes player nodes gone longer than this
export const STALE_ROOM_MS = 2 * 60 * 60 * 1000; // rooms idle this long may be deleted by anyone
export const FINISHED_IDLE_MS = 10 * 60 * 1000;  // finished match idle this long => host deletes room

// ------------------------------------------------------------------ rooms ---
export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;
export const NAME_MAX = 12;

// ------------------------------------------------------------------ arena ---
export const ARENA_W = 1280;
export const ARENA_H = 720;

// ------------------------------------------------------------------- blob ---
export const BLOB_R = 22;
export const ACCEL = 1400;              // units/s^2 while holding a direction
export const MAX_SPEED = 280;           // controlled top speed (launches exceed this)
export const FRICTION_MOVE = 1.5;       // exp damping per second while steering
export const FRICTION_IDLE = 7;         // exp damping per second with no input (slippery-ish)
export const OVERSPEED_DAMP = 2.2;      // extra damping while above MAX_SPEED (yeet decay)
export const BUMP_IMPULSE = 160;        // baseline bounce added to every blob-blob hit
export const WALL_RESTITUTION = 0.75;   // bounciness for launched/helium blobs
export const SQUASH_MAX = 0.15;         // +-15% squash & stretch
export const RESPAWN_MS = 2000;
export const INVULN_MS = 1000;
export const DEATH_PENALTY = 3;         // points lost on death (round total floors at 0)

// ------------------------------------------------------------------- fire ---
export const FIRE_FATAL_MS = 3000;      // continuous burn time before death

// ------------------------------------------------------------ match flow ---
export const ROUNDS_PER_MATCH = 10;     // default; lobby settings allow 5/10/15
export const INTRO_MS = 3000;
export const PLAY_MS = 30000;
export const RESULTS_MS = 6000;         // extended for the Voodoo Ballot vote window

// ----------------------------------------------------------------- curses ---
export const CURSE_MIN_GAP_MS = 8000;
export const CURSE_MAX_GAP_MS = 12000;
export const MAX_CURSES_PER_PLAYER = 2;
export const ROULETTE_SPIN_MS = 1200;

export const YEET_FORCE = 1400;
export const YEET_RECOIL = 300;
export const YEET_COOLDOWN_MS = 500;
export const LAVA_STILL_SPEED = 40;     // below this speed the Lava Feet fuse burns
export const LAVA_STILL_MS = 2000;
export const MOON_WIGGLES = 4;          // reversals needed...
export const MOON_WINDOW_MS = 1500;     // ...within this window
export const MOON_INVERT_MS = 5000;
export const MAGNET_PULL = 0.55;        // fraction of ACCEL pulling toward nearest blob
export const HELIUM_PERIOD_MS = 600;
export const HELIUM_SPEED_MULT = 1.5;   // impulse speed = MAX_SPEED * this
export const GREASE_FRICTION_MULT = 0.1;
export const DECOY_COUNT = 5;
export const DECOY_SPEED = 200;
export const LIAR_HILL_OFFSET = 150;    // how far the fake hill is drawn from the real one

// -------------------------------------------------------------- minigames ---
export const HILL_R = 110;
export const HILL_MOVE_MS = 10000;
export const HILL_PTS_PER_SEC = 2;

export const BOMB_FUSE_MIN_MS = 8000;
export const BOMB_FUSE_MAX_MS = 15000;
export const BOMB_PASS_CD_MS = 500;
export const BOMB_SPEED_MULT = 1.10;
export const BOMB_SURVIVE_PTS = 10;
export const BOMB_RESPAWN_GAP_MS = 2000;
export const BOMB_BLAST_R = 0;          // explosion kills holder only (0 = no splash)

export const CHICKEN_PTS_PER_SEC = 3;
export const CHICKEN_SLOW_MULT = 0.85;
export const CHICKEN_SPEED = 190;
export const CHICKEN_FLEE_R = 160;
export const CHICKEN_GRAB_CD_MS = 800;  // after a knock-loose, brief no-grab window
export const CHICKEN_LAUNCH = 600;      // speed the chicken flies when knocked loose

export const SHRINK_END_FRACTION = 0.30; // safe rect shrinks to 30% of dims by 30s
export const LBS_RANK_PTS = [20, 12, 8, 4, 2, 0, 0, 0];
export const LBS_YEET_FORCE = 900;      // mutual launch force for Last Blob touches

export const COINS_PER_SEC = 2;
export const COIN_PTS = 2;
export const COIN_R = 9;
export const BIGCOIN_EVERY_MS = 8000;
export const BIGCOIN_PTS = 10;
export const BIGCOIN_R = 18;
export const BIGCOIN_MAGNET = 0.25;     // fraction of ACCEL pulling everyone to the big coin

// ----------------------------------------------------------------- colors ---
// 8 high-contrast blob colors; colorIndex in /players points into this array.
export const COLORS = ['#ff5d5d', '#4dc3ff', '#7bf25e', '#ffd34d',
                       '#c97bff', '#ff9b2e', '#5effd0', '#ff7bd4'];

// ------------------------------------------------------------- state bits ---
// blobs in the snapshot are [x, y, vx, vy, flags, rMult%?]; flags bitmask:
export const F_DEAD = 1, F_INVULN = 2, F_FIRE = 4, F_BOMB = 8, F_CHICKEN = 16, F_FROZEN = 32;
// v2 flags:
export const F_SLEEP = 64;              // NARCOLEPSY nap (deflate + Zzz)
export const F_ZOMBIE = 128;            // INFECTION (green tint, groans)
export const F_TAXMAN = 256;            // TAX COLLECTOR hat (hidden while undercover)

// snapshot phase ids
export const PH_INTRO = 0, PH_PLAY = 1, PH_RESULTS = 2, PH_PODIUM = 3;

// ============================================================================
// v2 — CHAOS EXPANSION
// ============================================================================

// --------------------------------------------------------- round mutators ---
export const MUTATOR_CHANCE = 0.5;      // 50% of rounds get one mutator
export const BENNY_SPEED_MULT = 1.45;
export const BOUNCY_RESTITUTION = 0.95; // ultra-elastic walls
export const BOUNCY_BUMP_MULT = 2;      // all bump/knockback impulses doubled
export const BLACKOUT_LIGHT_R = 140;    // light radius around blobs/objectives
export const BLACKOUT_STROBE_EVERY_MS = 6000;
export const BLACKOUT_STROBE_MS = 400;
export const FRENZY_MIN_GAP_MS = 4000;  // CURSE FRENZY roulette cadence
export const FRENZY_MAX_GAP_MS = 5000;
export const FRENZY_CURSE_CAP = 3;      // simultaneous-curse cap under FRENZY
export const GALE_FORCE = 0.35;         // wind, fraction of ACCEL
export const GALE_ROTATE_MS = 5000;     // wind picks a new heading this often
export const TINY_ARENA_SCALE = 0.55;

// ---------------------------------------------------------- curses 10..17 ---
export const PHANTOM_DUR_MS = 9000;
export const PHANTOM_SHIMMER_MS = 2000; // faint outline for the final 2s
export const VOODOO_DUR_MS = 12000;
export const VOODOO_CD_MS = 1000;       // transfer cooldown
export const DRUNK_DUR_MS = 10000;
export const DRUNK_DELAY_MS = 600;      // input lag
export const DRUNK_DRIFT = 0.25;        // sinusoidal drift, fraction of ACCEL
export const FLIP_DUR_MS = 8000;        // UPSIDE DOWN
export const GIGANTIC_DUR_MS = 10000;
export const GIGANTIC_R_MULT = 2.2;
export const GIGANTIC_SPEED_MULT = 0.8;
export const GIGANTIC_BUMP_MULT = 1.5;  // their bumps hit harder
export const TEENY_DUR_MS = 10000;
export const TEENY_R_MULT = 0.45;
export const TEENY_SPEED_MULT = 1.25;
export const TEENY_BUMP_OUT = 0.3;      // their bumps do almost nothing
export const TEENY_LAUNCH_IN = 1.5;     // they get launched farther
export const SOUL_DUR_MS = 12000;
export const SOUL_SLACK = 220;          // rope length before the spring engages
export const SOUL_SPRING = 6;           // spring accel per unit of stretch
export const NARCO_DUR_MS = 12000;
export const NARCO_GAP_MIN_MS = 4000;
export const NARCO_GAP_MAX_MS = 6000;
export const NARCO_SLEEP_MS = 1200;

// ---------------------------------------------------------- arena hazards ---
export const HAZARD_WEIGHTS = [0.4, 0.4, 0.2]; // none / one / two
export const ROOMBA_SPEED = 0.45;       // fraction of MAX_SPEED
export const ROOMBA_R = 30;
export const ROOMBA_LOCK_MIN_MS = 2500; // re-targets nearest blob this often
export const ROOMBA_LOCK_MAX_MS = 4000;
export const ROOMBA_LAUNCH = 1000;
export const ROOMBA_BURN_MS = 1000;     // brief NON-lethal ignite
export const GEYSER_COUNT = 3;
export const GEYSER_R = 34;
export const GEYSER_IDLE_MIN_MS = 4000;
export const GEYSER_IDLE_MAX_MS = 7000;
export const GEYSER_TELEGRAPH_MS = 1500;
export const GEYSER_ERUPT_MS = 500;
export const GEYSER_LAUNCH = 900;
export const PORTAL_R = 26;
export const PORTAL_CD_MS = 1000;       // per-traveler cooldown
export const CONVEYOR_FORCE = 0.5;      // fraction of ACCEL along the arrows
export const CONVEYOR_FLIP_MS = 10000;
export const ANVIL_GAP_MIN_MS = 5000;
export const ANVIL_GAP_MAX_MS = 8000;
export const ANVIL_GROW_MS = 1400;      // shadow telegraph
export const ANVIL_HIT_R = 34;          // direct hit = squashed flat
export const ANVIL_SHOCK_R = 110;       // near miss = shove
export const ANVIL_SHOVE = 700;
export const ANVIL_REST_MS = 5000;      // stays as an obstacle
export const ANVIL_R = 26;

// -------------------------------------------------------- minigames 5..8 ---
export const MC_MUSIC_MIN_MS = 5000;    // MUSICAL CHAIRS music length
export const MC_MUSIC_MAX_MS = 9000;
export const MC_CHAIR_R = 34;
export const MC_SCRAMBLE_MS = 3000;     // time to find a chair
export const MC_CUT_PTS = 6;            // survive a cut
export const MC_WIN_PTS = 10;           // outright winner bonus
export const INF_ZOMBIE_SPEED = 1.08;
export const INF_SURVIVE_PPS = 3;       // points/sec while uninfected
export const INF_CONVERT_PTS = 5;
export const INF_GRACE_MS = 1000;       // patient zero can't convert instantly
export const SIMON_EVERY_MS = 6000;
export const SIMON_WINDOW_MS = 3000;
export const SIMON_OK_PTS = 4;
export const SIMON_FAIL_PTS = 5;
export const SIMON_BURN_MS = 1000;      // brief non-lethal ignite on fail
export const SIMON_SPIN_RADS = 5.5;     // input rotation needed for SPIN
export const TAX_STEAL_PTS = 5;
export const TAX_HOP_MS = 8000;         // taxman role hops this often
export const TAX_UNDERCOVER_MS = 3000;  // new taxman's hat is invisible
export const TAX_SPEED_MULT = 1.08;
export const TAX_VICTIM_CD_MS = 1000;

// -------------------------------------------------------------- social -----
export const VOTE_CURSE_TIERS = ['public']; // council curse is always PUBLIC
export const POPPY_BONUS = 0.15;        // leader's extra curse-target chance
export const EMOTE_CD_MS = 1000;        // 1 emote/sec, client AND rules enforced
export const EMOTES = ['😂', '😭', '😡', '📯'];
export const MATCH_LENGTHS = [5, 10, 15];
export const CHAOS_LEVELS = [0.5, 1, 1.5, 2];
export const MIN_ENABLED_MINIGAMES = 2;
export const MIN_ENABLED_CURSES = 3;
