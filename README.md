# ⚡ JINXED!

A chaotic top-down browser party game for **2–8 friends on a Discord call**.
You're all round blobs with googly eyes competing in dumb 30-second
minigames — while a **Curse Roulette** periodically slaps random curses on
random players. Some curses are announced. Some are **secret**. One is so
hidden that *not even the victim is told*. The real game is the yelling:
*"WHO is controlling my blob?!"*

No installs, no accounts, no server to run: it's a static page on GitHub
Pages with all multiplayer through Firebase's free tier.
**→ Set it up in ~15 minutes with [SETUP.md](SETUP.md).**

---

## How to play

1. One player opens the game URL, types a name, hits **CREATE ROOM**.
2. They read the big 4-letter code aloud on Discord (or click **copy invite
   link** and paste it in chat — the link pre-fills the code).
3. Everyone else joins. The host hits **START GAME**.
4. A match is **10 rounds** of random minigames, ~30 seconds each. Highest
   total score after round 10 gets the crown. **Rematch** is one click.

People who join mid-match spectate until the next round starts. If your
wifi hiccups, just reopen the link within a minute — you resume your blob
and score.

## Controls

| | |
|---|---|
| **Desktop** | **WASD** or **arrow keys** to move. That's it. Everything else is touching people. |
| **Phone** | Landscape. Touch anywhere on the lower half and drag — a virtual joystick appears under your finger. |
| **Sound** | 🔊 button, top-right corner. |

## The minigames

- **👑 KING OF THE HILL** — stand in the circle for points. It moves.
- **🪙 COIN GOBLIN** — coins rain down. The fat golden one magnetically drags
  *everyone* into the same pileup. It's a trap. Grab it anyway.
- **💣 HOT POTATO** — pass the bomb by touching people. The fuse length is
  secret. Survivors get points; the holder gets a fireworks funeral.
- **🐔 CHICKEN THIEF** — hold the panicking chicken for points. You're slower
  and a giant arrow marks you. Bumps knock it loose.
- **🌋 LAST BLOB STANDING** — the floor shrinks, the lava doesn't negotiate,
  and every touch launches people. Last blob wins big.
- **🪑 MUSICAL CHAIRS** — cheerful music, then it stops *abruptly* and there's
  one chair too few. 3 seconds to sit. Chairless players ignite.
- **🧟 INFECTION** — one of you is patient zero. Survivors earn points per
  second; zombies earn points per bite. Don't hug anybody.
- **📣 SIMON SCREAMS** — giant commands every few seconds ("TOUCH A WALL!",
  "STAND STILL!", "HUG SOMEBODY!"). Comply in 3s or burn briefly. If THE LIAR
  curse is on you, *your* command is different from everyone else's.
- **🎩 TAX COLLECTOR** — coins rain, but one player is the Taxman: every touch
  steals 5 points. The role hops every 8 seconds, and the new Taxman's hat is
  **invisible for the first 3 seconds**. Watch the accusations fly.

## The curses

Every 8–12 seconds the roulette picks a victim. Visibility is the weapon:

| Curse | Who's told | Effect |
|---|---|---|
| 🔥 **LAVA FEET** | everyone | stand still 2s and you ignite (fire kills in 3s and spreads by touch) |
| 🌙 **MOONWALKER** | victim only | wiggle indecisively → controls invert for 5s |
| 🖐 **YEET HANDS** | everyone | everyone you touch gets launched across the arena |
| 👻 **BODY SNATCHER** | **nobody** | you and a random player silently swap controls for 10s — revealed afterwards |
| 📜 **THE LIAR** | nobody (not even you) | your HUD and objective quietly lie to you for 10s |
| 🧲 **MAGNET BUTT** | victim only | constantly pulled toward the nearest blob |
| 👯 **DECOY SWARM** | announced, victim unnamed | 5 fake copies of someone spawn — figure out who multiplied |
| 🎈 **HELIUM** | everyone | uncontrollable pinball bouncing for 8s |
| 🧈 **GREASED** | victim only | friction drops to 10% — pure ice physics |
| 👤 **PHANTOM** | victim only | you become invisible — *to yourself*. Everyone else sees you fine. Beg for directions. |
| 🪄 **VOODOO** | victim only | touching anyone hands them ALL your curses, including this one. Curse hot potato. |
| 🍺 **DRUNK** | victim only | your inputs arrive 0.6s late, plus a gentle sway. The floor is a boat. |
| 🙃 **UPSIDE DOWN** | victim only | your *view* rotates 180°. Controls unchanged. That's the problem. |
| 🦣 **GIGANTIC** | everyone | radius ×2.2, slower, hits like a truck, can't hide. Eyes stay normal size (panic). |
| 🐜 **TEENY** | everyone | radius ×0.45, faster, bumps do nothing, gets launched into orbit. |
| ⛓ **SOULBOUND** | everyone | tethered to a random player by an elastic rope. Stray too far and you both get yanked. |
| 😴 **NARCOLEPSY** | everyone | randomly falls asleep for 1.2s — keeping momentum. Naps mid-flight. |

Secret curse info travels through a per-player private channel that
Firebase security rules make unreadable to everyone else — opening dev
tools won't save you.

## Round mutators (v2)

Half of all rounds get one extra rule, announced on the intro card:

| Mutator | Effect |
|---|---|
| ❓ **ANONYMOUS** | every blob identical gray, no names — including yours. Wiggle to find yourself. |
| 🎷 **BENNY HILL** | 1.45× speed for everyone + relentless chase music. |
| 🏰 **BOUNCY CASTLE** | ultra-elastic walls, doubled knockback. Physics has left the building. |
| 🪩 **BLACKOUT DISCO** | darkness except a light around each blob and the objective; periodic strobe. |
| ☕ **CURSE FRENZY** | curses every 4–5s, and you can carry 3 at once. |
| 🌪 **GALE WARNING** | a rotating wind shoves everyone; streaks show the direction. |
| 🪞 **MIRROR WORLD** | your screen is horizontally flipped. Controls aren't. |
| 🤏 **TINY ARENA** | the arena is 55% size. With 6+ players it's a mosh pit. |

## Arena hazards (v2)

Each round can roll up to two of these, on top of everything else:
**🔪 ROOMBA OF DOOM** (a patrolling disc with a taped-on kitchen knife — it
launches and briefly ignites whoever it touches, and yes, it can use
portals), **💨 GEYSERS** (telegraphed launch vents), **🌀 PORTALS** (a pair;
blobs, the chicken and the Roomba all teleport with momentum), **➡ CONVEYORS**
(drift strips that reverse every 10s), and **🪨 ANVIL WEATHER** (a shadow
grows under someone, then cartoon gravity applies — direct hits get
comically flattened).

## Social mischief (v2)

- **🗳 THE VOODOO BALLOT** — between rounds, secretly vote for who deserves to
  suffer. The winner starts the next round pre-cursed: "THE COUNCIL HAS
  SPOKEN." Counts are shown; voters never are.
- **🔥 THE FINALE** — the last round is double points, forced CURSE FRENZY,
  and a guaranteed hazard. Comeback fuel.
- **👑 TALL POPPY PROTOCOL** — the score leader wears a visible crown and
  silently attracts 15% more curses. The universe disapproves.
- **📯 EMOTE HORN** — keys 1–4 (or the mobile emote button): 😂 😭 😡 📯.
  Rate-limited to one per second, even in the database rules.
- **⚙ LOBBY CHAOS SETTINGS** — the host can tune curse frequency (×0.5–×2),
  match length (5/10/15 rounds), and toggle individual curses, minigames,
  mutators and hazards. Everyone else sees the panel with a lock on it.

## Debug panel

Append `?debug=1` to the URL: when you're hosting, a small panel appears
that can force any curse, queue any mutator/hazard/minigame for the next
round, and skip phases. Left in on purpose — it's how you QA comedy.

## Architecture (one paragraph)

There is no game server. The room creator's browser is the authority: it
runs the whole simulation (physics, minigames, curses, scoring) at 30 Hz
and publishes a compact snapshot to Firebase Realtime Database 10 times per
second; every other client just writes its joystick direction (only when it
changes) and renders the snapshots ~200 ms in the past with interpolation,
which makes Firebase's 100–300 ms round trips invisible for a bouncy party
game. If the host disconnects mid-round, the longest-tenured remaining
player claims the host seat through a guarded transaction, reconstructs the
simulation from the last snapshot, and the round carries on after a
2-second "⚡ summoning a new host…" banner. Abandoned rooms are
garbage-collected by the clients themselves under rules that allow deleting
any room idle for 2+ hours.

## Tuning the feel

Every gameplay number — speeds, knockback, curse durations, fuse lengths,
snapshot rates — lives in [`js/constants.js`](js/constants.js), commented.
Edit, `git push`, and your deployed game updates in about a minute.

## Repo map

```
index.html               the whole UI (5 screens)
css/style.css            cursed-carnival styling, responsive + landscape hint
js/firebase-config.js    ★ the only file you must edit (see SETUP.md)
js/constants.js          every tunable number
js/main.js               bootstrap, auth, screen routing
js/room.js               create/join/leave, presence, host migration, cleanup
js/host-sim.js           the authoritative simulation (host's browser only)
js/minigames.js          the 9 minigames
js/curses.js             the 17 curses
js/mutators.js           the 8 round mutators
js/hazards.js            the 5 arena hazards
js/net.js                all Firebase reads/writes (snapshots, inputs, private, votes, emotes)
js/render.js             canvas, interpolation, googly eyes, particles, HUD
js/input.js              keyboard + floating touch joystick
js/audio.js              procedurally synthesized sounds (no audio files)
firebase/database.rules.json   security rules, ready to paste
SETUP.md                 step-by-step Firebase + GitHub Pages guide
```
