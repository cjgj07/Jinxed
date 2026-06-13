# JINXED! — Setup Guide

Get from zero to a playable link in about **15 minutes**, all free. You'll
create a Firebase project (the multiplayer backend), paste two things into
place, and publish on GitHub Pages. No servers, no command-line tools beyond
git.

---

## Step 1 — Create a Firebase project (free Spark plan)

1. Go to https://console.firebase.google.com and sign in with any Google account.
2. Click **"Create a project"** (or "Add project").
3. Name it anything, e.g. `jinxed-party`. Click **Continue**.
4. When asked about **Google Analytics**, turn it **off** (not needed). Click **Create project**, wait, then **Continue**.

You're now on the project dashboard. You never need to add a billing card —
everything JINXED! uses is on the free **Spark** plan.

## Step 2 — Enable Anonymous Authentication

The game uses anonymous sign-in to give each browser a stable player ID
(that's what makes the security rules and reconnection work).

1. In the left sidebar: **Build → Authentication**.
2. Click **Get started**.
3. Open the **Sign-in method** tab.
4. In the providers list, click **Anonymous** (under "Native providers").
5. Flip the **Enable** toggle and click **Save**.

## Step 3 — Create a Realtime Database

1. Left sidebar: **Build → Realtime Database**.
2. Click **Create Database**.
3. Pick the **region closest to your friend group** (e.g. `europe-west1` for
   Europe, `us-central1` for the Americas). This affects latency for everyone,
   so choose where most players live.
4. When asked for security rules mode, pick **locked mode** (we replace the
   rules in the next step anyway). Click **Enable**.

## Step 4 — Paste the security rules

1. Still in **Realtime Database**, open the **Rules** tab.
2. Open this repo's [`firebase/database.rules.json`](firebase/database.rules.json),
   select **everything**, and copy it.
3. Delete what's in the console's rules editor, paste the file in, and click
   **Publish**. (The editor accepts the `//` comments — leave them in.)

**What these rules protect against:** other players reading your
`/private/{uid}` node (that's where SECRET and HIDDEN curse info lives, so
even a friend with dev tools open can't see who's cursed); non-hosts forging
game state or scores; players editing each other's names/inputs; hijacking
the host role while the real host is alive; and abandoned rooms living
forever (anyone may delete a room idle for 2+ hours, which is how cleanup
works without a server).

## Step 5 — Put your config into `js/firebase-config.js`

1. In the Firebase console click the **gear icon → Project settings**.
2. Scroll to **"Your apps"** and click the **`</>` (web)** icon to register a
   web app. Name it `jinxed`, do **not** tick Firebase Hosting, click
   **Register app**.
3. You'll see a code sample containing a `firebaseConfig = { ... }` object.
   Copy **just the object's contents**.
4. Open `js/firebase-config.js` in this repo. It looks like this:

   ```js
   export const firebaseConfig = {
     apiKey: "PASTE_YOUR_API_KEY_HERE",
     authDomain: "PASTE_YOUR_PROJECT.firebaseapp.com",
     databaseURL: "PASTE_YOUR_DATABASE_URL_HERE",
     projectId: "PASTE_YOUR_PROJECT_ID_HERE",
     storageBucket: "PASTE_YOUR_PROJECT.appspot.com",
     messagingSenderId: "PASTE_YOUR_SENDER_ID_HERE",
     appId: "PASTE_YOUR_APP_ID_HERE"
   };
   ```

   Replace the values so it looks like (with YOUR values):

   ```js
   export const firebaseConfig = {
     apiKey: "AIzaSyB1a2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q",
     authDomain: "jinxed-party.firebaseapp.com",
     databaseURL: "https://jinxed-party-default-rtdb.europe-west1.firebasedatabase.app",
     projectId: "jinxed-party",
     storageBucket: "jinxed-party.appspot.com",
     messagingSenderId: "123456789012",
     appId: "1:123456789012:web:abc123def456"
   };
   ```

   ⚠ **If the snippet Firebase shows you is missing `databaseURL`** (it
   sometimes is), get it from **Realtime Database** — it's the URL shown at
   the top of the Data tab, like
   `https://jinxed-party-default-rtdb.europe-west1.firebasedatabase.app`.

   (The `apiKey` is not a secret — it only identifies your project. The
   security rules are what control access.)

## Step 6 — Deploy on GitHub Pages

1. Create a new repository on https://github.com/new (e.g. `jinxed`), public.
2. Push this folder to it:

   ```
   git init
   git add .
   git commit -m "JINXED!"
   git branch -M main
   git remote add origin https://github.com/YOURNAME/jinxed.git
   git push -u origin main
   ```

3. On GitHub: repo → **Settings → Pages** (left sidebar).
4. Under **Build and deployment**: Source = **Deploy from a branch**,
   Branch = **main**, folder = **/ (root)**. Click **Save**.
5. Wait ~1 minute, refresh the Pages settings page — it shows your URL:
   `https://YOURNAME.github.io/jinxed/`.

From now on, updating the game is just `git push` — Pages redeploys
automatically in about a minute.

## Step 7 — Authorize the github.io domain in Firebase

Firebase Auth only accepts sign-ins from domains you've allowed:

1. Firebase console → **Build → Authentication → Settings** tab →
   **Authorized domains**.
2. Click **Add domain**, enter `YOURNAME.github.io`, confirm.

(`localhost` is pre-authorized, so local testing works out of the box.)

## Step 8 — Play!

Open `https://YOURNAME.github.io/jinxed/`, enter a name, **Create Room**,
read the 4-letter code to your friends on Discord (or hit **copy invite
link** and paste it in chat). 2–8 players. Start. Chaos.

> **Local testing tip:** browsers refuse to run ES modules from `file://`.
> To test locally, serve the folder with any static server, e.g.
> `python -m http.server 8000`, then open `http://localhost:8000`. Two
> browser tabs (or tab + phone) count as two players.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Full-screen "Almost there!" message | `js/firebase-config.js` still has placeholder values — do Step 5. |
| `auth/configuration-not-found` or sign-in fails | Anonymous auth not enabled (Step 2). |
| `auth/unauthorized-domain` in console | Your github.io domain isn't in Authorized domains (Step 7). |
| `PERMISSION_DENIED` everywhere | Rules not published (Step 4), or pasted partially. Re-paste the whole file. |
| `PERMISSION_DENIED` only when creating a room | Usually fine — it also happens internally on a room-code collision and the game retries. If EVERY create fails, re-check the rules paste. |
| "Room doesn't exist" for a code that should exist | Check both players use the SAME deployed URL/project, and that the room didn't idle out (2h cleanup). |
| `databaseURL` errors / "Cannot parse Firebase url" | The `databaseURL` field is missing or wrong in `firebase-config.js` — see the note in Step 5. |
| Game is choppy for everyone | The HOST's connection/browser drives the simulation — pick the player with the best connection to create the room, and keep that tab focused. |
| Stuck on a black screen on a phone | Rotate to landscape; the game asks for it in portrait. |

### Free-tier limits (you will not hit them)

The Spark plan allows **100 simultaneous database connections** and **10
GB/month** download. JINXED! is deliberately frugal: the host writes ~10
small snapshots/second (a few KB/s per room), clients write inputs only when
their direction changes (max ~10/s). A weekly game night with 8 friends uses
a tiny fraction of the quota. Abandoned rooms are garbage-collected by the
clients themselves (see rules), so the database doesn't grow over time.

---

## Database schema (reference)

```
/rooms/{ROOMCODE}                 // 4 uppercase letters, e.g. "KWXZ"
  meta: {
    createdAt, lastActivity,      // server timestamps; lastActivity bumped
                                  // by the host every 5s — drives cleanup
    status: "lobby"|"playing"|"finished",
    hostUid,                      // who runs the simulation
    round, minigameId, matchSeed
  }
  players/{uid}: {
    name,                         // ≤ 12 chars (rule-enforced)
    colorIndex,                   // 0..7 into the shared palette
    joinedAt,                     // host-migration priority order
    connected,                    // managed by onDisconnect()
    lastSeen,                     // 10s heartbeat (covers missed onDisconnect)
    score                         // cumulative match score (host-written)
  }
  inputs/{uid}: { x, y, t }       // direction in [-1,1], client timestamp;
                                  // written only on change, ≤ ~10/s
  state: { ... }                  // ONE compact blob, host-only, 10x/sec
  private/{uid}: {                // host-written, readable ONLY by that uid
    banner: {x, kind, ts},        // secret curse notifications
    fakeHud: {...} | null,        // THE LIAR's lies
    decoyCrown: true | null       // marks your real blob during DECOY SWARM
  }
  results: {
    rounds/r{N}: { points: {uid: n}, winner },
    final: { uid: score }
  }

/roomIndex/{ROOMCODE}: lastActivityMs   // queryable mirror for serverless GC
                                        // (querying /rooms itself would need
                                        // read access to /private — refused)
```

**`state` snapshot keys** (shortened to save bandwidth — written as one
`set()` so listeners get exactly one consistent event per snapshot):

| key | meaning |
|---|---|
| `seq`, `t` | snapshot counter, host clock (ms) |
| `ph` | phase: 0 intro · 1 play · 2 results · 3 podium |
| `rd`, `mg` | round number, minigame id (0 hill · 1 coins · 2 potato · 3 chicken · 4 lastblob) |
| `blobs` | `{uid: [x, y, vx, vy, flags]}` — integers; flags bitmask: 1 dead · 2 invulnerable · 4 on fire · 8 bomb · 16 chicken · 32 connection-frozen |
| `props` | minigame objects: `hill` `[x,y,r]`, `coins` `[[x,y,big]]`, `bomb` `[holderUid, urgency]` (exact fuse stays host-side), `chick` `[x,y,holderUid]`, `safe` `[x,y,w,h]`, `dec` decoys `[[x,y,ownerUid]]` |
| `timers` | `{pe: phaseEndsAt}` in host-clock ms |
| `pc` | PUBLIC curses only: `{uid: [[curseId, endsAt, extra]]}` — secret/hidden curses are **never** in shared state |
| `pts` | live round points per uid |
| `feed` | last 4 snark lines |
| `toast` | latest global announcement (or roulette trigger) |
| `ev` | recent one-shot events `[[id, kind, x, y, uid]]` for client-side particles/sounds (deduped by id) |
| `rp`, `quip`, `win` | results-phase: round points, announcer line, round winner |
| `st` | podium-phase final standings `[[uid, score]]` |
