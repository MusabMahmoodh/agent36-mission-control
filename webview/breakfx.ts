import type { BreakState, MissionState, WorkSession } from '../src/shared/types';
import { MODE, esc, post, saveUi, ui } from './core';

/**
 * Break mode. When a break starts the dashboard is swallowed by an effect (black hole, shattering
 * glass or a hyperspace jump), a calm countdown takes over, and when it ends everything comes back
 * with a "while you were away" summary. All views (dashboard + sidebars) follow the same state.
 */

type Fx = BreakState['fx'];
export const FX: [Fx | 'random', string, string][] = [
  ['blackhole', '🕳', 'Black hole'],
  ['shatter', '💥', 'Shatter'],
  ['warp', '✦', 'Warp'],
  ['random', '🎲', 'Surprise me'],
];

const LINES = [
  'Your agents are still typing. You don’t have to.',
  'Look at something 20 feet away for 20 seconds. Not a monitor.',
  'Stretch. Your spine has merge conflicts.',
  'Hydrate. Even GPUs need cooling.',
  'The CI will still be red in five minutes. Promise.',
  'Go touch grass. The pull requests will wait.',
  'No tokens are being spent on you right now. Enjoy it.',
  'Blink. Seriously, blink.',
  'Roll your shoulders back. Now the other way.',
  'Refactor your posture.',
  'git commit -m "human: took a break"',
  'Fun fact: rubber ducks also take breaks.',
  'Breathe in for 4… hold for 4… out for 4.',
  'Your future self says thanks.',
];

const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
let active: BreakState | undefined;
let state: MissionState | undefined;
let tick: ReturnType<typeof setInterval> | undefined;
let raf = 0;
let lineIdx = Math.floor(Math.random() * LINES.length);

const $ = (id: string) => document.getElementById(id);
const app = () => $('app')!;
const fxRoot = () => {
  let r = $('fx');
  if (!r) {
    r = document.createElement('div');
    r.id = 'fx';
    document.body.appendChild(r);
  }
  return r;
};
const rgb = (v: string, fb: string) => (getComputedStyle(document.body).getPropertyValue(v).trim() || fb);

// ════════════════════════════════════════ public
export function syncBreak(s: MissionState) {
  state = s;
  const b = s.breakTime;
  if (b && b.until > Date.now()) {
    if (!active || active.startedAt !== b.startedAt) start(b);
    active = b;
    paint();
  } else if (active) {
    const was = active;
    active = undefined;
    finish(was);
  }
  if (!$('brk-pop')?.classList.contains('hidden')) syncPopover();
}

// ════════════════════════════════════════ work session
// "Start work" runs a clock: time worked (breaks excluded) and a countdown to the next break, which the
// extension starts by itself every `breakEvery` minutes. Both numbers tick locally once a second.

const pad = (n: number) => String(n).padStart(2, '0');
/** 1:05:12 or 5:12 */
function hms(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:` : ''}${h ? pad(Math.floor((s % 3600) / 60)) : Math.floor((s % 3600) / 60)}:${pad(s % 60)}`;
}
/** ms worked so far: the session minus finished breaks and the one running now */
function workedMs(w: WorkSession, s: MissionState, now = Date.now()) {
  const onBreak = s.breakTime ? now - s.breakTime.startedAt : 0;
  return Math.max(0, now - w.startedAt - w.breakMs - onBreak);
}
/** ms until the automatic break (0 with the interval off) */
function nextBreakMs(w: WorkSession, s: MissionState, now = Date.now()) {
  return s.breakEvery ? Math.max(0, w.since + s.breakEvery * 60_000 - now) : 0;
}

/** Header button: Start work, or the live clocks of the running session (opens the popover). */
export function workButton(s: MissionState) {
  const w = s.work;
  if (!w)
    return `<button class="btn" data-work="start" title="${s.breakEvery ? `Start a work session: a ${s.breakEvery}-minute rhythm, breaks start by themselves (W)` : 'Start a work session timer (W) — set a break interval in ☕ for automatic breaks'}"><i class="codicon codicon-play"></i> Start work</button>`;
  const next = s.breakEvery ? hms(nextBreakMs(w, s)) : '';
  return `<button class="btn on brk-btn work-btn" data-brk-open="1" title="Work session: ${hms(workedMs(w, s))} worked, ${w.breaks} break${w.breaks === 1 ? '' : 's'}${s.breakEvery ? ` — automatic break in ${next}` : ''}. Click for a break now or to stop the session"><i class="codicon codicon-watch"></i> <span id="wk-worked">${hms(workedMs(w, s))}</span>${s.breakEvery ? `<small><i class="codicon codicon-coffee"></i> <span id="wk-next">${next}</span></small>` : ''}</button>`;
}

/** Once a second: the header clocks and, when open, the popover's session line. */
export function tickWork() {
  const s = state;
  const w = s?.work;
  if (!s || !w) return;
  const worked = $('wk-worked');
  if (worked) worked.textContent = hms(workedMs(w, s));
  const next = $('wk-next');
  if (next) next.textContent = hms(nextBreakMs(w, s));
  const pop = $('brk-pop');
  if (pop && !pop.classList.contains('hidden')) {
    const a = $('bp-wk-worked');
    if (a) a.textContent = hms(workedMs(w, s));
    const b = $('bp-wk-next');
    if (b) b.textContent = hms(nextBreakMs(w, s));
  }
}

function workRow(s: MissionState) {
  const w = s.work;
  const len = s.breakMinutes;
  if (!w)
    return `<div class="bp-work"><button class="btn primary" data-work="start"><i class="codicon codicon-play"></i> Start work</button><span>${s.breakEvery ? `a break every <b>${s.breakEvery} min</b>, started for you` : 'timer only until you set a break interval below'}</span></div>`;
  const started = new Date(w.startedAt);
  return `<div class="bp-work on">
    <div class="bp-wk-clock"><i class="codicon codicon-watch"></i><b id="bp-wk-worked">${hms(workedMs(w, s))}</b><span>worked since ${pad(started.getHours())}:${pad(started.getMinutes())} · ${w.breaks} break${w.breaks === 1 ? '' : 's'}</span></div>
    <div class="bp-wk-clock">${s.breakEvery ? `<i class="codicon codicon-coffee"></i><b id="bp-wk-next">${hms(nextBreakMs(w, s))}</b><span>to the next ${len}-min break</span>` : '<span class="dim">no automatic breaks: the interval below is 0</span>'}</div>
    <button class="btn" data-work="stop" title="End the session: the clock stops and breaks go back to reminders"><i class="codicon codicon-debug-stop"></i> Stop work</button>
  </div>`;
}

/** Header popover to pick length and effect. */
export function breakPopover() {
  return `<div class="brk-pop hidden" id="brk-pop">
    <div class="bp-h">☕ Take a break <span class="dim">your agents keep working</span></div>
    <div id="bp-work-row"></div>
    <div class="bp-l">How long <span id="bp-len-note"></span></div>
    <div class="bp-row" id="bp-min">${[5, 10, 15, 25].map((m) => `<a class="chip" data-brk-min="${m}">${m} min</a>`).join('')}<input id="bp-custom" type="number" min="1" max="240" placeholder="custom" /></div>
    <div class="bp-l">Exit effect</div>
    <div class="bp-row" id="bp-fx">${FX.map(([id, ico, name]) => `<a class="chip fx" data-brk-fx="${id}"><span>${ico}</span>${name}</a>`).join('')}</div>
    <button class="btn primary bp-go" data-brk-go="1">Start break now</button>
    <div class="bp-remind"><span>Break every</span><input id="bp-every" type="number" min="0" max="600" step="5" /><span>min</span><small class="dim">automatic in a work session, a reminder otherwise · 0 turns it off</small></div>
  </div>`;
}

export function syncPopover() {
  const ev = $('bp-every') as HTMLInputElement | null;
  if (ev && document.activeElement !== ev && state) ev.value = String(state.breakEvery ?? 50);
  const note = $('bp-len-note');
  if (note) note.textContent = state?.work ? '· also the automatic breaks' : '';
  const row = $('bp-work-row');
  if (row && state) {
    const html = workRow(state);
    if (row.dataset.html !== html) {
      row.dataset.html = html;
      row.innerHTML = html;
    }
  }
  document.querySelectorAll<HTMLElement>('[data-brk-min]').forEach((e) => e.classList.toggle('on', Number(e.dataset.brkMin) === ui.brkMin));
  document.querySelectorAll<HTMLElement>('[data-brk-fx]').forEach((e) => e.classList.toggle('on', e.dataset.brkFx === ui.brkFx));
  const c = $('bp-custom') as HTMLInputElement | null;
  if (c && ![5, 10, 15, 25].includes(ui.brkMin)) c.value = String(ui.brkMin);
}

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const el = t.closest<HTMLElement>('[data-brk-open],[data-brk-min],[data-brk-fx],[data-brk-go],[data-brk],[data-work]');
  const pop = $('brk-pop');
  if (!el) {
    if (pop && !pop.classList.contains('hidden') && !t.closest('#brk-pop')) pop.classList.add('hidden');
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const d = el.dataset;
  if (d.brkOpen) {
    if (state?.work && pop?.classList.contains('hidden')) ui.brkMin = state.breakMinutes; // the picker shows the automatic length
    pop?.classList.toggle('hidden');
    syncPopover();
  } else if (d.work) {
    post({ type: 'work', op: d.work === 'stop' ? 'stop' : 'start' });
    if (d.work === 'stop') pop?.classList.add('hidden');
  } else if (d.brkMin) {
    ui.brkMin = Number(d.brkMin);
    const c = $('bp-custom') as HTMLInputElement | null;
    if (c) c.value = '';
    saveUi();
    if (state?.work) post({ type: 'setting', key: 'break.minutes', value: ui.brkMin }); // automatic breaks take this length
    syncPopover();
  } else if (d.brkFx) {
    ui.brkFx = d.brkFx;
    saveUi();
    syncPopover();
  } else if (d.brkGo) {
    pop?.classList.add('hidden');
    post({ type: 'break', op: 'start', minutes: ui.brkMin, fx: ui.brkFx === 'random' ? undefined : ui.brkFx });
  } else if (d.brk === 'end') post({ type: 'break', op: 'end' });
  else if (d.brk === 'extend') post({ type: 'break', op: 'extend', minutes: 5 });
  else if (d.brk === 'notifs') {
    $('fx-wb')?.remove();
    document.getElementById('rail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (d.brk === 'close') $('fx-wb')?.remove();
}, true);

// reminder interval: saved to the agent36.break.remindEvery setting
document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id !== 'bp-every') return;
  const v = Math.round(Number(t.value));
  if (v >= 0 && v <= 600) post({ type: 'setting', key: 'break.remindEvery', value: v });
});

document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id !== 'bp-custom') return;
  const v = Math.round(Number(t.value));
  if (v >= 1 && v <= 240) {
    ui.brkMin = v;
    saveUi();
    syncPopover();
  }
});
// a custom length typed during a work session becomes the automatic length once the field is left
document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id !== 'bp-custom' || !state?.work) return;
  const v = Math.round(Number(t.value));
  if (v >= 1 && v <= 240) post({ type: 'setting', key: 'break.minutes', value: v });
});

// ════════════════════════════════════════ start
function start(b: BreakState) {
  stopLoop();
  $('fx-wb')?.remove();
  const fresh = Date.now() - b.startedAt < 5000 && MODE === 'full' && !reduced;
  const root = fxRoot();
  root.innerHTML = `<div class="brk fx-${b.fx} ${fresh ? 'intro' : ''} ${MODE !== 'full' ? 'small' : ''}" id="brk">
    <canvas class="brk-canvas" id="brk-canvas"></canvas>
    ${b.fx === 'shatter' && fresh ? '<svg class="cracks" id="brk-cracks"></svg>' : ''}
    <div class="brk-top"><div class="brk-tag">${b.auto ? '☕ BREAK TIME' : '☕ ON A BREAK'}</div></div>
    <div class="brk-ring">
      <svg viewBox="0 0 120 120"><circle class="trk" cx="60" cy="60" r="54"/><circle class="prog" id="brk-prog" cx="60" cy="60" r="54"/></svg>
      <div class="brk-time" id="brk-time"></div>
      <div class="brk-of" id="brk-of"></div>
    </div>
    <div class="brk-bottom">
      <div class="brk-line" id="brk-line">${esc(LINES[lineIdx])}</div>
      <div class="brk-away" id="brk-away"></div>
      <div class="brk-acts"><button class="btn" data-brk="extend">+5 min</button><button class="btn primary" data-brk="end">I’m back</button></div>
    </div>
  </div>`;
  if (MODE === 'full') {
    if (fresh) intro(b.fx);
    else app().style.visibility = 'hidden';
  }
  startLoop(b.fx, fresh);
  tick = setInterval(() => {
    paint();
    if (Math.floor(Date.now() / 1000) % 9 === 0) rotateLine();
  }, 1000);
}

function rotateLine() {
  const el = $('brk-line');
  if (!el) return;
  lineIdx = (lineIdx + 1) % LINES.length;
  el.classList.remove('swap');
  void el.offsetWidth;
  el.classList.add('swap');
  el.textContent = LINES[lineIdx];
}

function paint() {
  const b = active;
  if (!b) return;
  const left = Math.max(0, b.until - Date.now());
  const total = Math.max(1, b.until - b.startedAt);
  const sec = Math.ceil(left / 1000);
  const t = $('brk-time');
  if (t) t.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const of = $('brk-of');
  if (of) of.textContent = `of ${b.minutes} min${b.auto && state?.breakEvery ? ` · after ${state.breakEvery} min of work` : ''}`;
  const p = $('brk-prog') as SVGCircleElement | null;
  const C = 2 * Math.PI * 54;
  if (p) {
    p.style.strokeDasharray = `${C}`;
    p.style.strokeDashoffset = `${C * (1 - left / total)}`;
  }
  const away = $('brk-away');
  if (away && state) {
    const n = state.inbox.filter((i) => Date.parse(i.ts) >= b.startedAt).length;
    const working = state.agents.sessions.filter((x) => x.status === 'working').length;
    away.textContent = `${working ? `${working} agent${working > 1 ? 's' : ''} still working` : 'agents idle'} · ${n ? `${n} new notification${n > 1 ? 's' : ''} waiting` : 'nothing new yet'}`;
  }
}

// ════════════════════════════════════════ intro effects
function viewportOrigin(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  return `${innerWidth / 2 - r.left}px ${innerHeight / 2 - r.top}px`;
}

function intro(fx: Fx) {
  const a = app();
  a.style.transformOrigin = viewportOrigin(a);
  if (fx === 'blackhole') {
    a.animate(
      [
        { transform: 'none', filter: 'none', opacity: 1 },
        { transform: 'rotate(120deg) scale(0.7)', filter: 'blur(1px) hue-rotate(40deg)', opacity: 1, offset: 0.4 },
        { transform: 'rotate(720deg) scale(0)', filter: 'blur(8px) hue-rotate(120deg)', opacity: 0 },
      ],
      { duration: 2300, easing: 'cubic-bezier(.55,0,.85,.35)', fill: 'forwards' },
    ).onfinish = () => hideApp();
  } else if (fx === 'warp') {
    a.animate(
      [
        { transform: 'none', filter: 'none', opacity: 1 },
        { transform: 'scale(0.92)', filter: 'none', opacity: 1, offset: 0.25 },
        { transform: 'scale(3.2)', filter: 'blur(12px) brightness(2)', opacity: 0 },
      ],
      { duration: 1500, easing: 'cubic-bezier(.7,0,.9,.6)', fill: 'forwards' },
    ).onfinish = () => hideApp();
  } else shatter(false);
}

function hideApp() {
  const a = app();
  a.getAnimations().forEach((x) => x.cancel());
  a.style.visibility = 'hidden';
}

/** Crack the screen, then let the pieces fall (or, reversed, fly back into place). */
function shatter(reverse: boolean, done?: () => void) {
  const a = app();
  const W = innerWidth, H = innerHeight;
  const cx = W * (0.42 + Math.random() * 0.16), cy = H * (0.38 + Math.random() * 0.2);
  const D = Math.hypot(W, H);
  const N = 9;
  const radii = [0, D * 0.07, D * 0.2, D * 0.42, D * 1.1];
  const angles = Array.from({ length: N }, (_, i) => ((i + 0.3 + Math.random() * 0.4) / N) * Math.PI * 2);
  const V = radii.map((r, ri) => angles.map((ang) => {
    const rr = ri === 0 ? 0 : r * (0.85 + Math.random() * 0.3);
    const aa = ang + (ri ? (Math.random() - 0.5) * 0.25 : 0);
    return [cx + Math.cos(aa) * rr, cy + Math.sin(aa) * rr];
  }));
  const shards: { poly: number[][]; c: number[] }[] = [];
  for (let ri = 0; ri < radii.length - 1; ri++)
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const poly = ri === 0 ? [V[0][0], V[1][i], V[1][j]] : [V[ri][i], V[ri + 1][i], V[ri + 1][j], V[ri][j]];
      const c = [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
      shards.push({ poly, c });
    }

  // crack lines first (intro only)
  const cracks = $('brk-cracks');
  if (cracks && !reverse) {
    cracks.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const lines: string[] = [];
    for (let i = 0; i < N; i++) lines.push(`M${cx},${cy} ` + V.slice(1).map((ring) => `L${ring[i][0].toFixed(0)},${ring[i][1].toFixed(0)}`).join(' '));
    for (let ri = 1; ri < 4; ri++) lines.push('M' + V[ri].map((p) => `${p[0].toFixed(0)},${p[1].toFixed(0)}`).join(' L') + ' Z');
    cracks.innerHTML = `<circle cx="${cx}" cy="${cy}" r="6" class="impact"/>` + lines.map((d, k) => `<path d="${d}" style="animation-delay:${(k * 0.02).toFixed(2)}s"/>`).join('');
  }

  const layer = document.createElement('div');
  layer.className = 'shards';
  fxRoot().prepend(layer);
  const r = a.getBoundingClientRect();
  const proto = a.cloneNode(true) as HTMLElement;
  proto.style.cssText = `position:absolute;left:${r.left}px;top:${r.top}px;width:${r.width}px;margin:0;visibility:visible;`;
  const delay = reverse ? 0 : 420;
  let left = shards.length;
  for (const sh of shards) {
    const piece = document.createElement('div');
    piece.className = 'shard';
    piece.style.clipPath = `polygon(${sh.poly.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(',')})`;
    piece.style.transformOrigin = `${sh.c[0]}px ${sh.c[1]}px`;
    piece.appendChild(proto.cloneNode(true));
    layer.appendChild(piece);
    const dx = (sh.c[0] - cx) * (0.25 + Math.random() * 0.5);
    const dy = H * (0.9 + Math.random() * 0.6) + (sh.c[1] - cy) * 0.3;
    const rot = (Math.random() - 0.5) * 140;
    const frames = [
      { transform: 'translate(0,0) rotate(0deg)', opacity: 1 },
      { transform: `translate(${dx * 0.15}px,${-20 - Math.random() * 30}px) rotate(${rot * 0.1}deg)`, opacity: 1, offset: 0.12 },
      { transform: `translate(${dx}px,${dy}px) rotate(${rot}deg)`, opacity: 0.0 },
    ];
    const anim = piece.animate(reverse ? frames.slice().reverse() : frames, {
      duration: 1300 + Math.random() * 700,
      delay: delay + (reverse ? Math.random() * 200 : Math.hypot(sh.c[0] - cx, sh.c[1] - cy) / D * 260),
      easing: reverse ? 'cubic-bezier(.1,.6,.3,1)' : 'cubic-bezier(.45,0,.9,.55)',
      fill: 'both',
    });
    anim.onfinish = () => {
      if (--left === 0) {
        layer.remove();
        cracks?.remove();
        done?.();
      }
    };
  }
  if (!reverse) setTimeout(() => (a.style.visibility = 'hidden'), delay);
}

// ════════════════════════════════════════ canvas scenes
interface P { r: number; a: number; s: number; z: number; h: number }

function startLoop(fx: Fx, fresh: boolean) {
  const cv = $('brk-canvas') as HTMLCanvasElement | null;
  const ctx = cv?.getContext('2d');
  if (!cv || !ctx) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const size = () => {
    cv.width = innerWidth * dpr;
    cv.height = innerHeight * dpr;
  };
  size();
  addEventListener('resize', size);
  const A1 = rgb('--a1', '34, 211, 238'), A2 = rgb('--a2', '232, 121, 249'), A3 = rgb('--a3', '56, 189, 248');
  const cols = [A1, A2, A3];
  const t0 = performance.now();
  const small = MODE !== 'full';
  const parts: P[] = Array.from({ length: small ? 120 : fx === 'warp' ? 420 : 520 }, () => ({
    r: Math.random(), a: Math.random() * Math.PI * 2, s: 0.4 + Math.random(), z: Math.random(), h: Math.floor(Math.random() * 3),
  }));

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const t = (now - t0) / 1000;
    const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2;
    const S = Math.min(W, H);
    if (fx === 'blackhole') {
      ctx.fillStyle = 'rgba(2,3,10,0.28)';
      ctx.fillRect(0, 0, W, H);
      const grow = fresh ? Math.min(1, Math.max(0, (t - 0.2) / 1.6)) : 1;
      const R = (small ? 0.22 : 0.13) * S * (0.2 + 0.8 * grow);
      const spin = fresh ? 1 + 6 * Math.max(0, 1 - t / 3) : 1;
      // glow
      const g = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 3.2);
      g.addColorStop(0, `rgba(${A2},0.35)`);
      g.addColorStop(0.35, `rgba(${A1},0.10)`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalCompositeOperation = 'lighter';
      const drawP = (front: boolean) => {
        for (const p of parts) {
          const rr = R * 1.15 + p.r * S * 0.42;
          const y = Math.sin(p.a) * rr * 0.32;
          if (front !== y > 0) continue;
          const x = Math.cos(p.a) * rr;
          ctx.fillStyle = `rgba(${cols[p.h]},${(0.25 + (1 - p.r) * 0.7).toFixed(2)})`;
          const sz = (1 + (1 - p.r) * 2.2) * dpr;
          ctx.fillRect(cx + x, cy + y, sz * 1.8, sz);
        }
      };
      drawP(false);
      ctx.globalCompositeOperation = 'source-over';
      // event horizon + photon ring
      ctx.fillStyle = '#000';
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(${A1},0.9)`;
      ctx.lineWidth = 2 * dpr;
      ctx.shadowColor = `rgba(${A1},1)`;
      ctx.shadowBlur = 24 * dpr;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.04, 0, Math.PI * 2);
      ctx.stroke();
      // lensed far side of the disk, bent over the top of the hole
      ctx.strokeStyle = `rgba(${A2},0.55)`;
      ctx.lineWidth = 5 * dpr;
      ctx.beginPath();
      ctx.ellipse(cx, cy, R * 1.35, R * 1.2, 0, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.globalCompositeOperation = 'lighter';
      drawP(true);
      ctx.globalCompositeOperation = 'source-over';
      for (const p of parts) {
        p.a += (0.004 + 0.02 / (0.25 + p.r)) * p.s * spin * 0.6;
        p.r -= 0.0006 * p.s * spin;
        if (p.r < 0) {
          p.r = 1;
          p.a = Math.random() * Math.PI * 2;
        }
      }
    } else if (fx === 'warp') {
      const speed = fresh ? 0.004 + 0.05 * Math.max(0, 1 - t / 2.4) : 0.004;
      ctx.fillStyle = `rgba(2,3,12,${speed > 0.01 ? 0.25 : 0.55})`;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      for (const p of parts) {
        const px = (z: number) => cx + (Math.cos(p.a) * p.r * S * 0.6) / z;
        const py = (z: number) => cy + (Math.sin(p.a) * p.r * S * 0.6) / z;
        const z0 = Math.max(0.02, p.z), z1 = Math.max(0.02, p.z + speed * 6);
        ctx.strokeStyle = `rgba(${cols[p.h]},${Math.min(1, 0.2 + (1 - p.z)).toFixed(2)})`;
        ctx.lineWidth = (1 + (1 - p.z) * 1.8) * dpr;
        ctx.beginPath();
        ctx.moveTo(px(z1), py(z1));
        ctx.lineTo(px(z0), py(z0));
        ctx.stroke();
        p.z -= speed * p.s;
        if (p.z <= 0.02) {
          p.z = 1;
          p.a = Math.random() * Math.PI * 2;
          p.r = 0.05 + Math.random();
        }
      }
      ctx.globalCompositeOperation = 'source-over';
    } else {
      // shatter: dark glass with drifting glints
      ctx.fillStyle = 'rgba(3,5,14,0.35)';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      for (const p of parts.slice(0, 160)) {
        const x = (p.a / (Math.PI * 2)) * W;
        const y = ((p.z + t * 0.01 * p.s) % 1) * H;
        const tw = 0.3 + 0.7 * Math.abs(Math.sin(t * p.s * 1.7 + p.a * 7));
        ctx.fillStyle = `rgba(${cols[p.h]},${(tw * 0.5).toFixed(2)})`;
        const sz = (1 + p.r * 2) * dpr;
        ctx.beginPath();
        ctx.moveTo(x, y - sz * 2);
        ctx.lineTo(x + sz, y);
        ctx.lineTo(x, y + sz * 2);
        ctx.lineTo(x - sz, y);
        ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  };
  raf = requestAnimationFrame(frame);
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (tick) clearInterval(tick);
  tick = undefined;
}

// ════════════════════════════════════════ finish
function finish(b: BreakState) {
  stopLoop();
  const root = fxRoot();
  const overlay = $('brk');
  const a = app();
  const restore = () => {
    a.getAnimations().forEach((x) => x.cancel());
    a.style.visibility = '';
    a.style.transformOrigin = '';
  };
  if (overlay) {
    overlay.classList.add('leaving');
    setTimeout(() => overlay.remove(), 700);
  }
  if (MODE === 'full' && !reduced) {
    a.style.visibility = 'visible';
    a.style.transformOrigin = viewportOrigin(a);
    if (b.fx === 'shatter') {
      a.style.visibility = 'hidden';
      shatter(true, restore);
    } else {
      const from = b.fx === 'blackhole' ? { transform: 'rotate(-540deg) scale(0)', filter: 'blur(8px)', opacity: 0 } : { transform: 'scale(0.2)', filter: 'blur(10px) brightness(2)', opacity: 0 };
      a.animate([from, { transform: 'none', filter: 'none', opacity: 1 }], { duration: 1100, easing: 'cubic-bezier(.15,.75,.25,1)' }).onfinish = restore;
    }
  } else restore();
  welcomeBack(b, root);
}

function welcomeBack(b: BreakState, root: HTMLElement) {
  if (!state || MODE === 'notifications') return;
  const fresh = state.inbox.filter((i) => Date.parse(i.ts) >= b.startedAt);
  const waiting = state.agents.sessions.filter((x) => x.status === 'waiting').length;
  const errors = fresh.filter((i) => i.severity === 'error').length;
  const mins = Math.max(1, Math.round((Date.now() - b.startedAt) / 60000));
  const bits = [
    fresh.length ? `<b>${fresh.length}</b> new notification${fresh.length > 1 ? 's' : ''}` : 'nothing new',
    errors ? `<b class="bad">${errors} failure${errors > 1 ? 's' : ''}</b>` : '',
    waiting ? `<b class="warn">${waiting} agent${waiting > 1 ? 's' : ''} need you</b>` : '',
  ].filter(Boolean);
  const el = document.createElement('div');
  el.className = 'wb';
  el.id = 'fx-wb';
  el.innerHTML = `<span class="wb-ico">☕</span><div><div class="wb-h">Welcome back — ${mins} min away</div><div class="wb-s">${bits.join(' · ')}</div></div>${fresh.length ? '<a class="btn xs primary" data-brk="notifs">Show</a>' : ''}<a class="ndismiss" data-brk="close">×</a>`;
  $('fx-wb')?.remove();
  root.appendChild(el);
  setTimeout(() => el.classList.add('out'), 12000);
  setTimeout(() => el.remove(), 12600);
}
