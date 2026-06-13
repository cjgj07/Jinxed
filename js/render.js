// ============================================================================
// render.js — everything the player SEES. Pure client-side: consumes the
// 10 Hz snapshots (or the host's local 30 Hz feed), renders ~200 ms in the
// past with interpolation between the last two snapshots, briefly
// extrapolating if one is late. Particles, shake, trails and sounds are
// derived locally from snapshot events — they are never synced.
//
// v2 additions: mutator render paths (ANONYMOUS / MIRROR WORLD / BLACKOUT
// DISCO / TINY ARENA / GALE streaks), hazard drawing, soulbound ropes,
// taxman hats, zombie tint, sleep deflation, PHANTOM / UPSIDE DOWN private
// effects, emote pops, the Voodoo Ballot UI, and music loop switching.
// ============================================================================
import * as C from './constants.js';
import { CURSES } from './curses.js';
import { MINIGAMES, SIMON_COMMANDS } from './minigames.js';
import { MUTATORS } from './mutators.js';
import { sfx, setMusic } from './audio.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const ANON_COLOR = '#9a9aa8';

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255),
        b = clamp((n & 255) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}
function mix(hexA, hexB, t) {
  const a = parseInt(hexA.slice(1), 16), b = parseInt(hexB.slice(1), 16);
  const ch = (sh) => Math.round(lerp((a >> sh) & 255, (b >> sh) & 255, t));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

export class Renderer {
  constructor({ canvas, myUid, getPlayers, onPhase, onVote, dom }) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.myUid = myUid;
    this.getPlayers = getPlayers;
    this.onPhase = onPhase || (() => {});
    this.onVote = onVote || (() => {});
    this.dom = dom;
    this.delay = C.RENDER_DELAY_MS;

    this.buf = [];                 // [{s, at}]
    this.seenEv = new Set();
    this.lastToastTs = 0;
    this.lastBannerTs = 0;
    this.priv = null;              // my /private node
    this.eyes = new Map();         // uid -> googly pupil spring
    this.trails = new Map();       // uid -> [{x,y,t}]
    this.particles = [];
    this.flatDecals = [];          // anvil victims, comically flat for 1s
    this.emotePops = [];           // {uid, idx, until}
    this.shake = 0;
    this.lastPh = -1;
    this.lastHud = '';
    this.lastBallotKey = '';
    this.votedFor = null; this.votedRound = -1;
    this.beepAt = 0;
    this.running = false;
    this.rouletteUntil = 0;
    this.rouletteTimer = null;
    this.mirrorOn = false; this.flipOn = false;
    this.maskCv = null;            // offscreen darkness mask (BLACKOUT DISCO)
  }

  setDelay(ms) { this.delay = ms; }
  setPrivateData(p) {
    const old = this.priv;
    this.priv = p || null;
    const b = p && p.banner;
    if (b && b.ts !== this.lastBannerTs) {
      this.lastBannerTs = b.ts;
      this.banner(b.x, b.kind || 'secret', 4200);
      sfx.whisper();
    }
    if (p && p.decoyCrown && !(old && old.decoyCrown)) sfx.pop();
  }

  pushSnapshot(s) {
    if (!s) return;
    this.buf.push({ s, at: performance.now() });
    while (this.buf.length > 12) this.buf.shift();
    this.processEvents(s);
    this.processToast(s);
    if (s.ph !== this.lastPh) {
      const prev = this.lastPh;
      this.lastPh = s.ph;
      this.onPhaseChange(prev, s);
    }
    if (s.ph === C.PH_RESULTS) this.updateSplash(s);
  }

  start() {
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.frame();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  stop() {
    this.running = false;
    if (this.rouletteTimer) clearTimeout(this.rouletteTimer);
    setMusic(null);
    this.dom.card.classList.add('hidden');
    this.dom.splash.classList.add('hidden');
    this.dom.roulette.classList.add('hidden');
    if (this.dom.simon) this.dom.simon.classList.add('hidden');
  }

  // ------------------------------------------------------------ events ----
  processEvents(s) {
    for (const e of (s.ev || [])) {
      const [id, k, x, y, u] = e;
      if (this.seenEv.has(id)) continue;
      this.seenEv.add(id);
      if (this.seenEv.size > 400) this.seenEv = new Set([...this.seenEv].slice(-100));
      const col = this.colorOf(u);
      switch (k) {
        case 'pop':   this.burst(x, y, 26, col, 320); this.addShake(9); sfx.bwomp(); break;
        case 'boom':  this.burst(x, y, 60, '#ff9b2e', 520); this.burst(x, y, 30, '#ffd34d', 350);
                      this.addShake(20); sfx.boom(); break;
        case 'yeet':  this.burst(x, y, 12, '#ffffff', 260); this.addShake(6); sfx.yeet(); break;
        case 'coin':  this.burst(x, y, 8, '#ffd34d', 160); sfx.coin(); break;
        case 'bigget':this.burst(x, y, 24, '#ffd34d', 300); this.addShake(5); sfx.bigcoin(); break;
        case 'ign':   this.burst(x, y, 14, '#ff7b2e', 200); sfx.ignite(); break;
        case 'pass':  this.burst(x, y, 8, '#ffffff', 150); sfx.pass(); break;
        case 'grab':  sfx.cluck(); break;
        case 'drop':  this.burst(x, y, 10, '#ffffff', 180); sfx.cluck(); break;
        case 'dpop':  this.burst(x, y, 14, this.colorOf(u), 220); sfx.pop(); break;
        case 'bump':  this.burst(x, y, 5, '#cccccc', 120); sfx.bump(); break;
        case 'spawn': this.burst(x, y, 10, col, 140); break;
        case 'hillmove': sfx.tick(); break;
        case 'bombspawn': sfx.beep(); break;
        case 'bigcoin': sfx.tick(); break;
        // ------------------------------------------------------ v2 events --
        case 'snore': this.burst(x, y - 20, 4, '#cdeeff', 60); sfx.snore(); break;
        case 'groan': sfx.groan(); break;
        case 'infect': this.burst(x, y, 20, '#7bf25e', 260); sfx.groan(); break;
        case 'portal': this.burst(x, y, 16, '#c97bff', 240); sfx.portal(); break;
        case 'clunk': sfx.bump(); break;
        case 'hum':   sfx.hum(); break;
        case 'roomba': this.burst(x, y, 18, '#cccccc', 320); this.addShake(7); break;
        case 'geyser': this.burst(x, y, 30, '#9fe3ff', 420); this.addShake(6); sfx.go(); break;
        case 'anvilwarn': sfx.anvilwarn(); break;
        case 'anvil': this.burst(x, y, 36, '#aaaaaa', 420); this.addShake(18); sfx.anvil(); break;
        case 'flat': {
          this.flatDecals.push({ x, y, col: this.colorOf(u), until: performance.now() + 1000 });
          break;
        }
        case 'tax':   this.burst(x, y, 12, '#ffd34d', 220); sfx.chaching(); break;
        case 'voodoo': this.burst(x, y, 22, '#c97bff', 280); sfx.whisper(); break;
        case 'twang': sfx.twang(); break;
        case 'gust':  sfx.gust(); break;
        case 'sat':   this.burst(x, y, 8, '#7bf25e', 140); sfx.sat(); break;
        case 'simon': sfx.alarm(); break;
        case 'simonend': if (u && u !== '0') sfx.buzz(); break;
        case 'musicstop': setMusic(null); sfx.tick(); break;
        case 'emote': {
          const [uid, idx] = String(u).split(':');
          this.emotePops.push({ uid, idx: +idx || 0, until: performance.now() + 1500 });
          if ((+idx || 0) === 3) sfx.fanfare(); else sfx.pop();
          break;
        }
      }
    }
  }

  processToast(s) {
    const t = s.toast;
    if (!t || t.ts === this.lastToastTs) return;
    this.lastToastTs = t.ts;
    if (t.k === 'roulette') {
      this.runRoulette(t);
    } else {
      const style = t.s === 'vague' ? 'secret' : t.s === 'reveal' ? 'reveal' : t.s === 'sys' ? 'sys' : 'info';
      this.banner(t.x, style, 3500);
      if (t.s === 'vague') sfx.whisper();
      else if (t.s === 'reveal' || t.s === 'curse') sfx.curse();
    }
  }

  // 1.2s spinning roulette wheel overlay, lands on the curse icon. Only ever
  // shown for PUBLIC curses (the host never sends a roulette toast for
  // secret/hidden ones, so the wheel can't leak information).
  runRoulette(t) {
    const def = CURSES[t.cid];
    if (!def) return;
    const el = this.dom.roulette, icon = this.dom.rouletteIcon, label = this.dom.rouletteText;
    el.classList.remove('hidden');
    el.classList.remove('landed');
    label.textContent = 'CURSE ROULETTE';
    const all = Object.values(CURSES);
    let elapsed = 0, delayMs = 55;
    if (this.rouletteTimer) clearTimeout(this.rouletteTimer);
    const spin = () => {
      elapsed += delayMs;
      if (elapsed >= C.ROULETTE_SPIN_MS) {
        icon.textContent = def.icon;
        label.textContent = `${t.name} → ${def.name}`;
        el.classList.add('landed');
        this.banner(`⚡ ${t.name} HAS BEEN JINXED: ${def.name} ⚡`, 'curse', 3800);
        sfx.curse();
        this.rouletteTimer = setTimeout(() => el.classList.add('hidden'), 1600);
        return;
      }
      icon.textContent = all[Math.floor(Math.random() * all.length)].icon;
      sfx.ratchet();
      delayMs *= 1.16;
      this.rouletteTimer = setTimeout(spin, delayMs);
    };
    spin();
  }

  banner(text, kind = 'info', ms = 3000) {
    const d = document.createElement('div');
    d.className = 'banner ' + kind;
    d.textContent = text;
    this.dom.banners.appendChild(d);
    setTimeout(() => { d.classList.add('fading'); setTimeout(() => d.remove(), 450); }, ms);
    while (this.dom.banners.children.length > 3) this.dom.banners.firstChild.remove();
  }

  onPhaseChange(prev, s) {
    const mg = MINIGAMES[s.mg];
    if (s.ph === C.PH_INTRO && mg) {
      this.dom.splash.classList.add('hidden');
      this.dom.card.classList.toggle('finale', !!s.fin);
      this.dom.cardRound.textContent = s.fin
        ? `THE FINALE — DOUBLE POINTS. NO MERCY.`
        : `ROUND ${s.rd}`;
      this.dom.cardTitle.textContent = `${mg.icon} ${mg.name}`;
      this.dom.cardTag.textContent = mg.tagline;
      // mutator announcement, flashing, beneath the minigame name
      const mut = s.mut ? MUTATORS[s.mut] : null;
      this.dom.cardMut.textContent = mut ? `${mut.icon} MUTATOR: ${mut.name} — ${mut.line}` : '';
      this.dom.cardMut.classList.toggle('hidden', !mut);
      this.dom.card.classList.remove('hidden');
      if (s.fin) sfx.drumroll(); else sfx.fanfare();
    } else if (s.ph === C.PH_PLAY) {
      this.dom.card.classList.add('hidden');
      sfx.go();
    } else if (s.ph === C.PH_RESULTS) {
      this.votedFor = null; this.votedRound = s.rd; this.lastBallotKey = '';
      this.updateSplash(s);
      this.dom.splash.classList.remove('hidden');
      sfx.fanfare();
      setTimeout(() => sfx.drumroll(), 600); // the ballot ceremony drumroll
    } else if (s.ph === C.PH_PODIUM) {
      this.dom.splash.classList.add('hidden');
    }
    if (s.ph !== C.PH_PLAY) {
      setMusic(null);
      if (this.dom.simon) this.dom.simon.classList.add('hidden');
    }
    this.onPhase(s.ph, s);
  }

  updateSplash(s) {
    const players = this.getPlayers();
    const rp = s.rp || {};
    const votes = s.votes || {};
    const rows = Object.entries(rp).sort((a, b) => b[1] - a[1]);
    const key = JSON.stringify([s.rd, rows, votes, this.votedFor]);
    if (key === this.lastBallotKey) return;
    this.lastBallotKey = key;

    this.dom.splashList.innerHTML = rows.map(([uid, n]) => {
      const p = players[uid] || {};
      const col = C.COLORS[p.colorIndex || 0];
      const win = uid === s.win;
      const vc = votes[uid] ? `<span class="vote-count">🗳${votes[uid]}</span>` : '';
      return `<div class="splash-row">
        <span class="mini-blob ${win ? 'spin' : ''}" style="background:${col}"><i></i><i></i></span>
        <span class="splash-name" style="color:${col}">${esc(p.name || '???')}</span>${vc}
        <span class="splash-pts">+${n}</span>
        <span class="splash-total">(${(p.score != null ? p.score : 0)})</span>
      </div>`;
    }).join('');
    this.dom.splashQuip.textContent = `📢 ${s.quip || ''}`;

    // THE VOODOO BALLOT — tap who deserves to suffer. Counts shown, voters
    // never. (Big-thumb-friendly buttons; see css .ballot-blob.)
    const targets = Object.keys(s.blobs || rp).filter(uid => uid !== this.myUid && players[uid]);
    if (targets.length) {
      this.dom.ballot.innerHTML =
        `<div class="ballot-title">🗳 who deserves to suffer?</div>` +
        `<div class="ballot-row">` +
        targets.map(uid => {
          const p = players[uid] || {};
          const col = C.COLORS[p.colorIndex || 0];
          const sel = this.votedFor === uid ? ' sel' : '';
          return `<button class="ballot-blob${sel}" data-uid="${esc(uid)}">
            <span class="mini-blob" style="background:${col}"><i></i><i></i></span>
            <span>${esc(p.name || '?')}</span></button>`;
        }).join('') + `</div>`;
      for (const btn of this.dom.ballot.querySelectorAll('.ballot-blob')) {
        btn.onclick = () => {
          if (this.votedFor) return;            // one vote per round
          this.votedFor = btn.dataset.uid;
          this.lastBallotKey = '';
          this.onVote(this.votedFor, s.rd);
          sfx.tick();
        };
      }
    } else {
      this.dom.ballot.innerHTML = '';
    }
  }

  // ----------------------------------------------------------- particles --
  burst(x, y, n, color, speed) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, sp = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: 0.3 + Math.random() * 0.5, t: 0, r: 2 + Math.random() * 5, color, grav: 0,
      });
    }
    if (this.particles.length > 700) this.particles.splice(0, this.particles.length - 700);
  }
  addShake(n) { this.shake = Math.min(28, this.shake + n); }

  // in-arena text that stays readable under MIRROR WORLD / UPSIDE DOWN
  label(ctx, str, x, y) {
    if (!this.mirrorOn && !this.flipOn) { ctx.fillText(str, x, y); return; }
    ctx.save();
    ctx.translate(x, y);
    if (this.flipOn) ctx.rotate(Math.PI);
    if (this.mirrorOn) ctx.scale(-1, 1);
    ctx.fillText(str, 0, 0);
    ctx.restore();
  }

  // --------------------------------------------------------- frame loop ---
  frame() {
    const ctx = this.ctx, cv = this.cv;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const cssW = cv.clientWidth, cssH = cv.clientHeight;
    if (cv.width !== Math.floor(cssW * dpr)) { cv.width = Math.floor(cssW * dpr); cv.height = Math.floor(cssH * dpr); }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#14101f';
    ctx.fillRect(0, 0, cv.width, cv.height);

    if (!this.buf.length) return;
    const newest = this.buf[this.buf.length - 1];
    const estNow = newest.s.t + (performance.now() - newest.at);
    const renderT = estNow - this.delay;

    // bracketing snapshots
    let s1 = newest.s, s2 = newest.s, alpha = 0;
    for (let i = this.buf.length - 1; i > 0; i--) {
      if (this.buf[i - 1].s.t <= renderT) {
        s1 = this.buf[i - 1].s; s2 = this.buf[i].s;
        alpha = clamp((renderT - s1.t) / Math.max(1, s2.t - s1.t), 0, 1);
        break;
      }
    }
    const extrapMs = clamp(renderT - newest.s.t, 0, C.EXTRAPOLATE_MAX_MS);
    const s = s2; // newest props/meta; positions interpolated below

    // v2: arena can shrink (TINY ARENA); everything scales off snapshot dims
    const AW = s.aw || C.ARENA_W, AH = s.ah || C.ARENA_H;
    this.AW = AW; this.AH = AH;
    const scale = Math.min(cv.width / AW, cv.height / AH);
    const ox = (cv.width - AW * scale) / 2, oy = (cv.height - AH * scale) / 2;

    // shake
    this.shake *= 0.88;
    const shx = (Math.random() - 0.5) * this.shake, shy = (Math.random() - 0.5) * this.shake;
    ctx.setTransform(scale, 0, 0, scale, ox + shx * scale, oy + shy * scale);

    // MIRROR WORLD (mutator) and UPSIDE DOWN (private curse) — both are pure
    // view transforms; labels counter-rotate via this.label()
    this.mirrorOn = s.mut === 7;
    const flip = this.priv && this.priv.flip;
    this.flipOn = !!(flip && estNow < (flip.until || 0));
    if (this.mirrorOn) { ctx.translate(AW, 0); ctx.scale(-1, 1); }
    if (this.flipOn) { ctx.translate(AW / 2, AH / 2); ctx.rotate(Math.PI); ctx.translate(-AW / 2, -AH / 2); }

    this.anon = s.mut === 1;       // ANONYMOUS: identical gray blobs, no names

    this.drawArena(ctx, AW, AH);
    this.drawHazards(ctx, s, estNow);
    this.drawProps(ctx, s, estNow);
    this.drawRopes(ctx, s);
    this.drawDecoys(ctx, s);
    this.drawFlatDecals(ctx);
    this.drawBlobs(ctx, s1, s2, alpha, extrapMs, estNow);
    this.drawChickenOverlay(ctx, s);
    this.drawWind(ctx, s, AW, AH);
    this.tickParticles(ctx);
    if (s.mut === 4) this.drawBlackout(ctx, s, estNow, AW, AH, scale);

    this.updateHud(s, estNow);
    this.updateMusic(s);
    this.handleBeeps(s);
  }

  // -------------------------------------------------------------- arena ---
  drawArena(ctx, AW, AH) {
    ctx.fillStyle = '#231b3a';
    rr(ctx, -16, -16, AW + 32, AH + 32, 28); ctx.fill();
    ctx.fillStyle = '#312853';
    rr(ctx, 0, 0, AW, AH, 18); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.035)';
    for (let x = 40; x < AW; x += 80)
      for (let y = 40; y < AH; y += 80) {
        ctx.beginPath(); ctx.arc(x, y, 3.5, 0, TAU); ctx.fill();
      }
  }

  // ------------------------------------------------------------ hazards ---
  drawHazards(ctx, s, estNow) {
    const t = performance.now();
    for (const hz of ((s.props && s.props.hz) || [])) {
      if (hz.h === 1) {                                    // ROOMBA OF DOOM
        const a = (hz.a || 0) / 10;
        ctx.save();
        ctx.translate(hz.x, hz.y);
        ctx.rotate(a);
        ctx.fillStyle = '#777b85';
        ctx.beginPath(); ctx.arc(0, 0, C.ROOMBA_R, 0, TAU); ctx.fill();
        ctx.strokeStyle = '#4a4d55'; ctx.lineWidth = 4; ctx.stroke();
        ctx.fillStyle = '#5a5d66';
        ctx.beginPath(); ctx.arc(0, 0, C.ROOMBA_R * 0.55, 0, TAU); ctx.fill();
        // THE KNIFE (taped on — draw the tape, it matters)
        ctx.fillStyle = '#d8dde6';
        ctx.beginPath();
        ctx.moveTo(C.ROOMBA_R - 4, -5); ctx.lineTo(C.ROOMBA_R + 34, 0); ctx.lineTo(C.ROOMBA_R - 4, 5);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#6b4a2b';
        ctx.fillRect(C.ROOMBA_R - 14, -4, 12, 8);          // handle
        ctx.fillStyle = 'rgba(200,200,160,.8)';
        ctx.fillRect(C.ROOMBA_R - 8, -8, 7, 16);           // the tape
        // angry LED
        ctx.fillStyle = Math.floor(t / 300) % 2 ? '#ff3b3b' : '#7a1010';
        ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
        ctx.restore();
      } else if (hz.h === 2) {                             // GEYSERS
        for (const [x, y, phase] of (hz.v || [])) {
          ctx.fillStyle = '#243150';
          ctx.beginPath(); ctx.arc(x, y, C.GEYSER_R, 0, TAU); ctx.fill();
          ctx.strokeStyle = '#3d5380'; ctx.lineWidth = 3; ctx.stroke();
          if (phase === 1) {                               // bubbling telegraph
            for (let i = 0; i < 2; i++) {
              this.particles.push({
                x: x + (Math.random() - 0.5) * C.GEYSER_R, y: y + (Math.random() - 0.5) * 10,
                vx: 0, vy: -40 - Math.random() * 40, life: 0.4, t: 0,
                r: 2 + Math.random() * 4, color: '#9fe3ff', grav: 0,
              });
            }
          } else if (phase === 2) {                        // ERUPTION column
            for (let i = 0; i < 5; i++) {
              this.particles.push({
                x: x + (Math.random() - 0.5) * 20, y,
                vx: (Math.random() - 0.5) * 60, vy: -300 - Math.random() * 250,
                life: 0.5, t: 0, r: 3 + Math.random() * 6, color: '#cdeeff', grav: 400,
              });
            }
          }
        }
      } else if (hz.h === 3) {                             // PORTALS
        for (const [pair, hue] of [[hz.a, '#c97bff'], [hz.b, '#5effd0']]) {
          const [x, y] = pair;
          for (let ring = 0; ring < 3; ring++) {
            ctx.strokeStyle = hue;
            ctx.globalAlpha = 0.85 - ring * 0.25;
            ctx.lineWidth = 4 - ring;
            ctx.beginPath();
            ctx.arc(x, y, C.PORTAL_R - ring * 7, t / (300 + ring * 120) % TAU, t / (300 + ring * 120) % TAU + TAU * 0.7);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      } else if (hz.h === 4) {                             // CONVEYORS
        const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
        for (const [x, y, w, h, dir] of (hz.s || [])) {
          ctx.fillStyle = 'rgba(20,14,40,.55)';
          rr(ctx, x, y, w, h, 10); ctx.fill();
          ctx.save();
          ctx.beginPath(); rr(ctx, x, y, w, h, 10); ctx.clip();
          const [dx, dy] = DIRS[dir];
          const off = (t / 16) % 48;
          ctx.strokeStyle = 'rgba(255,211,77,.35)'; ctx.lineWidth = 7;
          if (dx !== 0) {
            for (let sx = x - 48; sx < x + w + 48; sx += 48) {
              const px = sx + off * dx;
              ctx.beginPath();
              ctx.moveTo(px, y + 6); ctx.lineTo(px + 14 * dx, y + h / 2); ctx.lineTo(px, y + h - 6);
              ctx.stroke();
            }
          } else {
            for (let sy = y - 48; sy < y + h + 48; sy += 48) {
              const py = sy + off * dy;
              ctx.beginPath();
              ctx.moveTo(x + 6, py); ctx.lineTo(x + w / 2, py + 14 * dy); ctx.lineTo(x + w - 6, py);
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      } else if (hz.h === 5) {                             // ANVIL WEATHER
        for (const [x, y, prog] of (hz.sh || [])) {        // growing shadows
          const p = prog / 100;
          ctx.fillStyle = `rgba(0,0,0,${0.25 + p * 0.4})`;
          ctx.beginPath();
          ctx.ellipse(x, y, 8 + p * (C.ANVIL_HIT_R - 4), (8 + p * (C.ANVIL_HIT_R - 4)) * 0.55, 0, 0, TAU);
          ctx.fill();
        }
        for (const [x, y] of (hz.an || [])) {              // resting anvils
          ctx.fillStyle = '#3c4048';
          ctx.beginPath();                                  // iconic silhouette
          ctx.moveTo(x - 26, y - 14); ctx.lineTo(x + 26, y - 14);
          ctx.lineTo(x + 14, y - 2); ctx.lineTo(x + 12, y + 8);
          ctx.lineTo(x + 18, y + 14); ctx.lineTo(x - 18, y + 14);
          ctx.lineTo(x - 12, y + 8); ctx.lineTo(x - 14, y - 2);
          ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#565b66';
          ctx.fillRect(x - 26, y - 16, 52, 5);
        }
      }
    }
  }

  drawProps(ctx, s, estNow) {
    const p = s.props || {};
    const t = performance.now();

    if (s.mg === 0 && p.hill) {
      let [hx, hy, hr] = p.hill;
      // THE LIAR: my fake hill is drawn offset — only I see the wrong one
      const fh = this.fakeHud();
      if (fh && fh.hx != null) { hx += fh.hx; hy += fh.hy; }
      ctx.fillStyle = 'rgba(255,211,77,.16)';
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4; ctx.setLineDash([16, 10]);
      ctx.lineDashOffset = -t / 40;
      ctx.beginPath(); ctx.arc(hx, hy, hr, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '34px serif'; ctx.textAlign = 'center';
      this.label(ctx, '👑', hx, hy - hr - 10);
    }

    if ((s.mg === 1 || s.mg === 8) && p.coins) {
      for (const [x, y, big] of p.coins) {
        const r = big ? C.BIGCOIN_R : C.COIN_R;
        if (big) {
          ctx.fillStyle = `rgba(255,211,77,${0.25 + 0.15 * Math.sin(t / 150)})`;
          ctx.beginPath(); ctx.arc(x, y, r + 10, 0, TAU); ctx.fill();
        }
        ctx.fillStyle = '#ffd34d';
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
        ctx.fillStyle = '#b8860b';
        ctx.beginPath(); ctx.arc(x, y, r * 0.62, 0, TAU); ctx.fill();
        ctx.fillStyle = '#ffe9a3';
        ctx.beginPath(); ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.22, 0, TAU); ctx.fill();
      }
    }

    if (s.mg === 4 && p.safe) {
      const [x, y, w, h] = p.safe;
      const AW = this.AW, AH = this.AH;
      // lava outside the safe rect
      ctx.fillStyle = '#b33710';
      ctx.fillRect(0, 0, AW, y);
      ctx.fillRect(0, y + h, AW, AH - y - h);
      ctx.fillRect(0, y, x, h);
      ctx.fillRect(x + w, y, AW - x - w, h);
      ctx.fillStyle = 'rgba(255,160,40,.5)';
      for (let i = 0; i < 14; i++) {
        const bx = (i * 197 + t * 0.04) % AW;
        const by = (i * 131) % AH;
        if (bx < x || bx > x + w || by < y || by > y + h) {
          ctx.beginPath(); ctx.arc(bx, by, 9 + 5 * Math.sin(t / 200 + i * 2), 0, TAU); ctx.fill();
        }
      }
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 4;
      ctx.strokeRect(x, y, w, h);
    }

    // MUSICAL CHAIRS — the chairs (claimed ones glow green)
    if (s.mg === 5 && p.mc && p.mc.ch) {
      for (const [x, y, claimed] of p.mc.ch) {
        ctx.fillStyle = claimed ? 'rgba(123,242,94,.25)' : 'rgba(255,255,255,.12)';
        ctx.strokeStyle = claimed ? '#7bf25e' : '#fff';
        ctx.lineWidth = 3;
        ctx.setLineDash(claimed ? [] : [10, 8]);
        ctx.lineDashOffset = -t / 50;
        ctx.beginPath(); ctx.arc(x, y, C.MC_CHAIR_R, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '22px serif'; ctx.textAlign = 'center';
        this.label(ctx, '🪑', x, y + 8);
      }
    }
  }

  // SOULBOUND — wobbly elastic rope between the two victims
  drawRopes(ctx, s) {
    const ropes = (s.props && s.props.rope) || [];
    if (!ropes.length) return;
    const t = performance.now();
    for (const [ua, ub] of ropes) {
      const a = (s.blobs || {})[ua], b = (s.blobs || {})[ub];
      if (!a || !b) continue;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const taut = d > C.SOUL_SLACK;
      const amp = taut ? 4 : 18 - d / 25;
      ctx.strokeStyle = taut ? '#ff5d5d' : '#cbb8f0';
      ctx.lineWidth = taut ? 4 : 3;
      ctx.beginPath();
      const SEG = 12;
      for (let i = 0; i <= SEG; i++) {
        const f = i / SEG;
        const x = lerp(a[0], b[0], f), y = lerp(a[1], b[1], f);
        const px = -(b[1] - a[1]) / (d || 1), py = (b[0] - a[0]) / (d || 1);
        const w = Math.sin(f * Math.PI * 3 + t / 90) * amp * Math.sin(f * Math.PI);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x + px * w, y + py * w);
      }
      ctx.stroke();
      ctx.font = '16px serif'; ctx.textAlign = 'center';
      this.label(ctx, '⛓', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 8);
    }
  }

  drawDecoys(ctx, s) {
    const dec = (s.props && s.props.dec) || [];
    const players = this.getPlayers();
    const t = performance.now();
    dec.forEach(([x, y, owner], i) => {
      const p = players[owner] || {};
      const col = this.anon ? ANON_COLOR : C.COLORS[p.colorIndex || 0];
      const wob = Math.sin(t / 130 + i * 2) * 2;
      this.drawBlobBody(ctx, x, y + wob, col, this.anon ? '' : (p.name || '???'), {
        ex: Math.sin(t / 300 + i), ey: Math.cos(t / 370 + i), squashX: 1, squashY: 1, alpha: 1,
      });
    });
  }

  drawFlatDecals(ctx) {
    const now = performance.now();
    for (let i = this.flatDecals.length - 1; i >= 0; i--) {
      const f = this.flatDecals[i];
      if (now > f.until) { this.flatDecals.splice(i, 1); continue; }
      // comically flat: a pancaked ellipse with X X eyes
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = f.col;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y + C.BLOB_R * 0.6, C.BLOB_R * 1.7, C.BLOB_R * 0.35, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#141414';
      ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
      this.label(ctx, '×   ×', f.x, f.y + C.BLOB_R * 0.65);
      ctx.globalAlpha = 1;
    }
  }

  drawBlobs(ctx, s1, s2, alpha, extrapMs, estNow) {
    const players = this.getPlayers();
    const now = performance.now();
    const myPriv = this.priv;
    const phantom = myPriv && myPriv.phantom;
    const phantomOn = phantom && estNow < (phantom.until || 0);
    const phantomShimmer = phantomOn && (phantom.until - estNow) < C.PHANTOM_SHIMMER_MS;

    for (const [uid, b2] of Object.entries(s2.blobs || {})) {
      const flags = b2[4] || 0;
      const b1 = (s1.blobs || {})[uid] || b2;
      let x = lerp(b1[0], b2[0], alpha) + b2[2] * extrapMs / 1000;
      let y = lerp(b1[1], b2[1], alpha) + b2[3] * extrapMs / 1000;
      const vx = b2[2], vy = b2[3];
      const p = players[uid] || {};
      const isZombie = flags & C.F_ZOMBIE;
      let col = this.anon ? ANON_COLOR : C.COLORS[p.colorIndex || 0];
      if (isZombie) col = mix(col, '#3fae4f', 0.65);       // INFECTION tint
      const rad = ((b2[5] || 100) / 100) * C.BLOB_R;       // GIGANTIC / TEENY

      if (flags & C.F_DEAD) { this.trails.delete(uid); continue; }

      // PHANTOM: my own blob is invisible to me (shimmer in the final 2s)
      if (uid === this.myUid && phantomOn) {
        if (phantomShimmer) {
          ctx.globalAlpha = 0.18 + 0.1 * Math.sin(now / 90);
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, rad, 0, TAU); ctx.stroke();
          ctx.globalAlpha = 1;
        }
        continue;     // no body, no name tag — beg your friends for directions
      }

      // trail for fast (yeeted / helium) blobs
      const speed = Math.hypot(vx, vy);
      let trail = this.trails.get(uid);
      if (!trail) this.trails.set(uid, trail = []);
      if (speed > C.MAX_SPEED * 1.2) trail.push({ x, y, t: now });
      while (trail.length && now - trail[0].t > 350) trail.shift();
      for (const tp of trail) {
        const a = 1 - (now - tp.t) / 350;
        ctx.globalAlpha = a * 0.25;
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(tp.x, tp.y, rad * 0.7 * a, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;

      // googly eye spring (pupils lag behind velocity — mandatory comedy)
      let eye = this.eyes.get(uid);
      if (!eye) this.eyes.set(uid, eye = { px: 0, py: 0, pvx: 0, pvy: 0, lvx: 0, lvy: 0 });

      // dust puff on a hard direction change
      const lsp = Math.hypot(eye.lvx, eye.lvy);
      if (speed > 80 && lsp > 80 && (vx * eye.lvx + vy * eye.lvy) / (speed * lsp) < -0.2) {
        this.burst(x, y + rad * 0.6, 5, '#9a8fb8', 90);
      }
      eye.lvx = vx; eye.lvy = vy;

      const dt = 1 / 60;
      const tx = clamp(-vx * 0.014, -5, 5), ty = clamp(-vy * 0.014, -5, 5);
      eye.pvx += ((tx - eye.px) * 90 - eye.pvx * 9) * dt;
      eye.pvy += ((ty - eye.py) * 90 - eye.pvy * 9) * dt;
      eye.px += eye.pvx * dt; eye.py += eye.pvy * dt;

      // squash & stretch along velocity
      const sq = clamp(speed / C.MAX_SPEED, 0, 1.6) * C.SQUASH_MAX;
      const ang = Math.atan2(vy, vx);

      const invuln = (flags & C.F_INVULN) && Math.floor(now / 90) % 2 === 0;
      const frozen = flags & C.F_FROZEN;
      const asleep = flags & C.F_SLEEP;

      this.drawBlobBody(ctx, x, y, col, this.anon ? '' : (p.name || '???'), {
        ex: eye.px, ey: eye.py, stretch: sq, ang, r: rad,
        alpha: invuln ? 0.35 : frozen ? 0.55 : 1,
        scared: !!(flags & (C.F_FIRE | C.F_BOMB)),
        asleep: !!asleep,
        zombie: !!isZombie,
      });

      // fire
      if (flags & C.F_FIRE) {
        for (let i = 0; i < 2; i++) {
          this.particles.push({
            x: x + (Math.random() - 0.5) * 26, y: y - 6 - Math.random() * 18,
            vx: (Math.random() - 0.5) * 40, vy: -80 - Math.random() * 90,
            life: 0.35, t: 0, r: 3 + Math.random() * 5,
            color: Math.random() < 0.5 ? '#ff7b2e' : '#ffd34d', grav: 0,
          });
        }
      }
      if (asleep) {
        ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = '#cdeeff';
        this.label(ctx, 'Z z z', x + rad * 0.8, y - rad - 10);
      }
      if (flags & C.F_BOMB) {
        ctx.font = '30px serif'; ctx.textAlign = 'center';
        this.label(ctx, '💀', x, y - rad - 26);
      }
      if (flags & C.F_TAXMAN) {
        // the hat. the terrible, wonderful hat.
        ctx.fillStyle = '#16121f';
        ctx.fillRect(x - rad * 0.8, y - rad - 6, rad * 1.6, 5);
        ctx.fillRect(x - rad * 0.45, y - rad - 26, rad * 0.9, 21);
        ctx.fillStyle = '#ffd34d';
        ctx.fillRect(x - rad * 0.45, y - rad - 11, rad * 0.9, 4);
      }
      if (flags & C.F_CHICKEN) {
        // giant arrow over the chicken holder
        const bob = Math.sin(now / 140) * 5;
        ctx.fillStyle = '#ffd34d';
        ctx.beginPath();
        ctx.moveTo(x, y - rad - 38 + bob);
        ctx.lineTo(x - 16, y - rad - 62 + bob);
        ctx.lineTo(x - 7, y - rad - 62 + bob);
        ctx.lineTo(x - 7, y - rad - 84 + bob);
        ctx.lineTo(x + 7, y - rad - 84 + bob);
        ctx.lineTo(x + 7, y - rad - 62 + bob);
        ctx.lineTo(x + 16, y - rad - 62 + bob);
        ctx.closePath(); ctx.fill();
      }
      if (frozen) {
        ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
        ctx.fillStyle = '#9fe3ff';
        this.label(ctx, `📡 ${this.anon ? '???' : (p.name || '???')} lost connection…`, x, y - rad - 30);
      }

      // public curse icons orbiting the blob + lava-feet fuse ring
      const pcs = (s2.pc && s2.pc[uid]) || [];
      const pcList = Array.isArray(pcs[0]) ? pcs : (pcs.length ? [pcs] : []);
      pcList.forEach((pcEntry, idx) => {
        const def = CURSES[pcEntry[0]];
        if (!def) return;
        const oa = now / 400 + idx * 2.1;
        ctx.font = '20px serif'; ctx.textAlign = 'center';
        ctx.fillText(def.icon, x + Math.cos(oa) * (rad + 14), y + Math.sin(oa) * (rad + 14) + 6);
        if (pcEntry[0] === 1 && pcEntry[2] > 0) {
          // shrinking fuse ring telegraphs the 2s Lava Feet window
          const prog = pcEntry[2] / 100;
          ctx.strokeStyle = `rgba(255,90,40,${0.5 + prog * 0.5})`;
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(x, y, rad + 22 - prog * 18, 0, TAU); ctx.stroke();
        }
      });

      // DECOY SWARM: tiny crown dot marks MY real blob — suppressed under
      // ANONYMOUS (identity hints are part of the mutator's cruelty)
      if (uid === this.myUid && myPriv && myPriv.decoyCrown && !this.anon) {
        ctx.fillStyle = '#ffd34d';
        ctx.beginPath(); ctx.arc(x, y - rad - 8, 4, 0, TAU); ctx.fill();
      }

      // emote pops
      for (const ep of this.emotePops) {
        if (ep.uid !== uid || now > ep.until) continue;
        const age = 1 - (ep.until - now) / 1500;
        ctx.font = `${26 + age * 6}px serif`; ctx.textAlign = 'center';
        ctx.globalAlpha = age > 0.8 ? (1 - age) * 5 : 1;
        this.label(ctx, C.EMOTES[ep.idx] || '😂', x, y - rad - 34 - age * 18);
        ctx.globalAlpha = 1;
      }
    }
    this.emotePops = this.emotePops.filter(ep => now <= ep.until);
  }

  drawBlobBody(ctx, x, y, col, name, o) {
    const r = o.r || C.BLOB_R;
    ctx.save();
    ctx.globalAlpha = o.alpha != null ? o.alpha : 1;
    ctx.translate(x, y);
    if (o.asleep) {
      ctx.scale(1.15, 0.78);                  // NARCOLEPSY deflation
    } else if (o.stretch) {
      ctx.rotate(o.ang);
      ctx.scale(1 + o.stretch, 1 - o.stretch);
      ctx.rotate(-o.ang);
    }
    const grad = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.2, 0, 0, r * 1.15);
    grad.addColorStop(0, shade3(col, 45));
    grad.addColorStop(1, col);
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = shade3(col, -70); ctx.stroke();
    // googly eyes — FIXED size regardless of body size: a GIGANTIC blob with
    // normal eyes reads as pure panic. (spec-mandated comedy)
    const er = C.BLOB_R * 0.34, eo = r * 0.42;
    for (const sgn of [-1, 1]) {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(sgn * eo, -r * 0.22, er, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 1.5; ctx.stroke();
      if (o.asleep) {                          // closed eyes
        ctx.strokeStyle = '#141414'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(sgn * eo - er * 0.5, -r * 0.22);
        ctx.lineTo(sgn * eo + er * 0.5, -r * 0.22); ctx.stroke();
        continue;
      }
      const pr = o.scared ? er * 0.3 : er * 0.46;
      ctx.fillStyle = o.zombie ? '#7a1010' : '#141414';
      ctx.beginPath();
      ctx.arc(sgn * eo + clamp(o.ex || 0, -er * 0.45, er * 0.45),
              -r * 0.22 + clamp(o.ey || 0, -er * 0.45, er * 0.45), pr, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    // name (ANONYMOUS passes name='' — no tag at all)
    if (name) {
      ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,.55)'; this.label(ctx, name, x + 1, y - r - 8);
      ctx.fillStyle = '#fff'; this.label(ctx, name, x, y - r - 9);
    }
  }

  drawChickenOverlay(ctx, s) {
    if (s.mg !== 3 || !s.props || !s.props.chick) return;
    const [x, y, holder] = s.props.chick;
    const t = performance.now();
    const bob = holder ? 0 : Math.sin(t / 110) * 3;
    // small white blob with a beak and panicked eyes
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(x, y + bob, 13, 0, TAU); ctx.fill();
    ctx.strokeStyle = '#bbb'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#ff9b2e';
    ctx.beginPath();
    ctx.moveTo(x + 11, y + bob - 2); ctx.lineTo(x + 20, y + bob + 1); ctx.lineTo(x + 11, y + bob + 4);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d33';
    ctx.beginPath(); ctx.arc(x + 2, y + bob - 12, 3.5, 0, TAU); ctx.fill();
    for (const sgn of [-1, 1]) {
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(x + sgn * 5 + 3, y + bob - 4, 4.5, 0, TAU); ctx.fill();
      ctx.fillStyle = '#111';
      const ja = t / 90 + sgn; // panicked darting pupils
      ctx.beginPath(); ctx.arc(x + sgn * 5 + 3 + Math.cos(ja) * 1.7, y + bob - 4 + Math.sin(ja) * 1.7, 1.8, 0, TAU); ctx.fill();
    }
  }

  // GALE WARNING — drifting streaks telegraph the wind direction
  drawWind(ctx, s, AW, AH) {
    if (s.mut !== 6 || s.props == null || s.props.wind == null) return;
    const a = s.props.wind / 100;
    for (let i = 0; i < 2; i++) {
      this.particles.push({
        x: Math.random() * AW, y: Math.random() * AH,
        vx: Math.cos(a) * 320, vy: Math.sin(a) * 320,
        life: 0.6, t: 0, r: 1.6, color: 'rgba(205,238,255,0.7)', grav: 0, streak: a,
      });
    }
  }

  // BLACKOUT DISCO — darkness mask with soft light holes; synced strobe
  drawBlackout(ctx, s, estNow, AW, AH, scale) {
    if ((estNow % C.BLACKOUT_STROBE_EVERY_MS) < C.BLACKOUT_STROBE_MS) return; // STROBE!
    const RES = 4; // quarter-res offscreen mask
    const mw = Math.ceil(AW / RES), mh = Math.ceil(AH / RES);
    if (!this.maskCv) this.maskCv = document.createElement('canvas');
    if (this.maskCv.width !== mw) { this.maskCv.width = mw; this.maskCv.height = mh; }
    const m = this.maskCv.getContext('2d');
    m.globalCompositeOperation = 'source-over';
    m.fillStyle = 'rgba(6,4,14,0.93)';
    m.clearRect(0, 0, mw, mh);
    m.fillRect(0, 0, mw, mh);
    m.globalCompositeOperation = 'destination-out';
    const holes = [];
    const lr = C.BLACKOUT_LIGHT_R;
    for (const [uid, b] of Object.entries(s.blobs || {})) {
      if ((b[4] || 0) & C.F_DEAD) continue;
      // PHANTOM victims cast no light for themselves (they can't find
      // themselves anyway — that's the point)
      const ph = this.priv && this.priv.phantom;
      if (uid === this.myUid && ph && estNow < (ph.until || 0)) continue;
      holes.push([b[0], b[1], lr]);
    }
    for (const d of ((s.props && s.props.dec) || [])) holes.push([d[0], d[1], lr]);
    const p = s.props || {};
    if (p.hill) holes.push([p.hill[0], p.hill[1], lr + 40]);
    if (p.chick) holes.push([p.chick[0], p.chick[1], lr]);
    if (p.bomb && p.bomb[0] && s.blobs && s.blobs[p.bomb[0]]) {
      const hb = s.blobs[p.bomb[0]];
      holes.push([hb[0], hb[1], lr + 30]);
    }
    if (p.mc && p.mc.ch) for (const c of p.mc.ch) holes.push([c[0], c[1], lr * 0.8]);
    if (p.coins) for (const c of p.coins) if (c[2]) holes.push([c[0], c[1], lr * 0.7]);
    for (const [hx, hy, hr] of holes) {
      const g = m.createRadialGradient(hx / RES, hy / RES, 0, hx / RES, hy / RES, hr / RES);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(0.7, 'rgba(0,0,0,0.85)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      m.fillStyle = g;
      m.beginPath(); m.arc(hx / RES, hy / RES, hr / RES, 0, TAU); m.fill();
    }
    ctx.drawImage(this.maskCv, 0, 0, AW, AH);
  }

  tickParticles(ctx) {
    const dt = 1 / 60;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.t += dt;
      if (p.t >= p.life) { this.particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.grav || 0) * dt;
      const a = 1 - p.t / p.life;
      ctx.globalAlpha = a;
      if (p.streak != null) {                  // wind streaks are little dashes
        ctx.strokeStyle = p.color; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - Math.cos(p.streak) * 18, p.y - Math.sin(p.streak) * 18);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * a, 0, TAU); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- HUD ---
  fakeHud() {
    const fh = this.priv && this.priv.fakeHud;
    return fh && Date.now() < (fh.until || 0) + 60000 ? fh : null;
  }

  colorOf(uid) {
    const p = this.getPlayers()[uid];
    return p ? C.COLORS[p.colorIndex || 0] : '#ffffff';
  }

  updateHud(s, estNow) {
    const remaining = Math.max(0, Math.ceil((((s.timers || {}).pe || 0) - estNow) / 1000));
    const players = this.getPlayers();
    const mg = MINIGAMES[s.mg];
    const fh = this.fakeHud();

    let myPts = (s.pts && s.pts[this.myUid]) || 0;
    if (fh && fh.mul) myPts = myPts * fh.mul; // THE LIAR: doubled counter
    let objective = mg ? `${mg.icon} ${mg.name} — ${mg.tagline}` : '';
    if (fh && fh.tag) objective = fh.tag;     // THE LIAR: fake objective
    if (s.mut && MUTATORS[s.mut]) objective += `  ·  ${MUTATORS[s.mut].icon} ${MUTATORS[s.mut].name}`;
    if (s.fin) objective += '  ·  🔥 FINALE ×2';

    // TALL POPPY: everyone can see who the universe is aiming at
    const leader = Object.entries(players)
      .filter(([, p]) => (p.score || 0) > 0)
      .sort((a, b) => (b[1].score || 0) - (a[1].score || 0))[0];

    // SIMON SCREAMS giant command (DOM — always upright, even mirrored)
    if (this.dom.simon) {
      const cmd = s.mg === 7 && s.props && s.props.cmd;
      if (cmd && s.ph === C.PH_PLAY) {
        let idx = cmd[0];
        if (fh && fh.cmdShift) idx = (idx + fh.cmdShift) % SIMON_COMMANDS.length; // THE LIAR
        this.dom.simon.textContent = SIMON_COMMANDS[idx];
        this.dom.simon.classList.remove('hidden');
      } else {
        this.dom.simon.classList.add('hidden');
      }
    }

    const scoreRows = Object.entries(players)
      .sort((a, b) => (b[1].score || 0) - (a[1].score || 0))
      .map(([uid, p]) => {
        const me = uid === this.myUid ? ' me' : '';
        const off = p.connected === false ? ' off' : '';
        const crown = leader && leader[0] === uid ? ' 👑' : '';
        return `<div class="score-row${me}${off}"><span class="dot" style="background:${C.COLORS[p.colorIndex || 0]}"></span>${esc(p.name || '?')}${crown}<b>${p.score || 0}</b></div>`;
      }).join('');

    const key = [s.ph, s.rd, remaining, myPts, objective, scoreRows, (s.feed || []).join('|'),
                 !!(s.blobs && s.blobs[this.myUid])].join('~');
    if (key === this.lastHud) return;
    this.lastHud = key;

    this.dom.round.textContent = s.fin ? 'FINALE' : `ROUND ${s.rd}`;
    this.dom.timer.textContent = s.ph === C.PH_PLAY ? remaining : '';
    this.dom.timer.classList.toggle('low', s.ph === C.PH_PLAY && remaining <= 5);
    this.dom.objective.textContent = s.ph === C.PH_PLAY ? `${objective}  ·  you: ${myPts} pts` : '';
    this.dom.scores.innerHTML = scoreRows;
    this.dom.feed.innerHTML = (s.feed || []).map(f => `<div class="feed-line">${esc(f)}</div>`).join('');
    const spectating = s.ph === C.PH_PLAY && !(s.blobs && s.blobs[this.myUid]);
    this.dom.spectate.classList.toggle('hidden', !spectating);
  }

  // music loops: chairs tune while the music phase runs; Benny Hill chase
  // for the whole round under that mutator. setMusic(null) cuts ABRUPTLY.
  updateMusic(s) {
    let want = null;
    if (s.ph === C.PH_PLAY) {
      if (s.mg === 5 && s.props && s.props.mc && s.props.mc.m === 0) want = 'chairs';
      else if (s.mut === 2) want = 'benny';
    }
    setMusic(want);
  }

  handleBeeps(s) {
    if (s.mg !== 2 || !s.props || !s.props.bomb) return;
    const urg = s.props.bomb[1] || 0;
    if (!urg) return;
    const interval = urg >= 3 ? 180 : urg === 2 ? 450 : 900;
    const now = performance.now();
    if (now - this.beepAt > interval) { this.beepAt = now; sfx.beep(); }
  }
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// shade() that tolerates both #hex and rgb() inputs (zombie tint uses rgb)
function shade3(col, amt) {
  if (col.startsWith('#')) return shade(col, amt);
  const m = col.match(/rgb\((\d+),(\d+),(\d+)\)/);
  if (!m) return col;
  const c = (v) => clamp(+v + amt, 0, 255);
  return `rgb(${c(m[1])},${c(m[2])},${c(m[3])})`;
}

function esc(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// ------------------------------------------------------- podium confetti ---
let confettiRAF = 0;
export function startConfetti(canvas) {
  const ctx = canvas.getContext('2d');
  const parts = [];
  for (let i = 0; i < 140; i++) {
    parts.push({
      x: Math.random() * canvas.width, y: -Math.random() * canvas.height,
      vy: 60 + Math.random() * 160, vx: (Math.random() - 0.5) * 60,
      r: 3 + Math.random() * 5, color: C.COLORS[i % C.COLORS.length],
      spin: Math.random() * TAU, spinV: (Math.random() - 0.5) * 6,
    });
  }
  let last = performance.now();
  const loop = (t) => {
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    if (canvas.width !== canvas.clientWidth) { canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight; }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of parts) {
      p.y += p.vy * dt; p.x += p.vx * dt + Math.sin(t / 300 + p.spin) * 0.6;
      p.spin += p.spinV * dt;
      if (p.y > canvas.height + 10) { p.y = -10; p.x = Math.random() * canvas.width; }
      ctx.save();
      ctx.translate(p.x, p.y); ctx.rotate(p.spin);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.r, -p.r * 0.6, p.r * 2, p.r * 1.2);
      ctx.restore();
    }
    confettiRAF = requestAnimationFrame(loop);
  };
  confettiRAF = requestAnimationFrame(loop);
}
export function stopConfetti() {
  if (confettiRAF) cancelAnimationFrame(confettiRAF);
  confettiRAF = 0;
}
