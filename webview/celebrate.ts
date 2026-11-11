import type { AgentSession, MissionState } from '../src/shared/types';

/**
 * When an agent finishes a task: a short chime and its robot waves with the result for a few seconds.
 * When an agent starts needing you: a softer two-note ping. Sounds are synthesized (Web Audio), so the
 * extension ships no audio files, and they respect the agent36.sound setting.
 */

const CELEBRATE_MS = 10_000;
let prev: Map<string, AgentSession['status']> | undefined;
const party = new Map<string, { until: number; msg: string }>();
let redraw: () => void = () => {};
let timer: ReturnType<typeof setTimeout> | undefined;
/** Sessions whose chime already played while the panel was hidden (no second chime on return). */
const heard = new Set<string>();

/** The extension says an agent finished / needs you while this panel is hidden: just the sound. */
export function hiddenSound(m: { done?: string[]; needs?: string[] }) {
  for (const id of [...(m.done ?? []), ...(m.needs ?? [])]) heard.add(id);
  if (m.done?.length) chime();
  else if (m.needs?.length) ping();
}

export function setCelebrateRedraw(fn: () => void) {
  redraw = fn;
}

/** The result a finished agent is showing off, if it is still celebrating. */
export function celebration(id: string): { msg: string } | undefined {
  const c = party.get(id);
  return c && c.until > Date.now() ? c : undefined;
}

/** Compare with the previous state; celebrate finished agents, ping for ones that need you. */
export function observeAgents(s: MissionState) {
  const now = new Map(s.agents.sessions.map((a) => [a.id, a.status] as const));
  if (!prev) {
    prev = now; // first state after load: nothing "just" happened
    return;
  }
  let done = 0; // chimes still to play (not already heard while hidden)
  let needs = 0;
  let celebrating = false;
  for (const a of s.agents.sessions) {
    const before = prev.get(a.id);
    if (before === 'working' && (a.status === 'idle' || a.status === 'done') && !a.bgTasks) {
      party.set(a.id, { until: Date.now() + CELEBRATE_MS, msg: (a.lastMessage ?? '').replace(/\s+/g, ' ').trim() });
      celebrating = true;
      if (!heard.delete(a.id)) done++;
    } else if (before && before !== 'waiting' && a.status === 'waiting' && !heard.delete(a.id)) needs++;
  }
  prev = now;
  if (s.sound !== false) {
    if (done) chime();
    else if (needs) ping();
  }
  if (celebrating) schedule();
}

function schedule() {
  clearTimeout(timer);
  const next = Math.min(...[...party.values()].map((c) => c.until).filter((t) => t > Date.now()));
  if (!Number.isFinite(next)) return;
  timer = setTimeout(() => {
    for (const [id, c] of party) if (c.until <= Date.now()) party.delete(id);
    redraw();
    schedule();
  }, Math.max(50, next - Date.now() + 30));
}

// ───────── sound
let ctx: AudioContext | undefined;
function audio(): AudioContext | undefined {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return undefined;
  }
}
// browsers only start audio after a user gesture: warm it up on the first interaction
for (const ev of ['pointerdown', 'keydown'])
  addEventListener(ev, () => void audio(), { once: true, passive: true });

/** One soft bell-like note: sine + a quiet octave, quick attack, long decay. */
function note(c: AudioContext, freq: number, at: number, dur: number, gain: number) {
  const out = c.createGain();
  out.gain.setValueAtTime(0, at);
  out.gain.linearRampToValueAtTime(gain, at + 0.012);
  out.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  out.connect(c.destination);
  for (const [mult, g] of [
    [1, 1],
    [2, 0.18],
  ] as const) {
    const o = c.createOscillator();
    const og = c.createGain();
    o.type = 'sine';
    o.frequency.value = freq * mult;
    og.gain.value = g;
    o.connect(og).connect(out);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
}

/** Task done: a bright rising arpeggio (C6 · E6 · G6 · C7). */
export function chime() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.02;
  [1046.5, 1318.5, 1568, 2093].forEach((f, i) => note(c, f, t + i * 0.085, 0.9 - i * 0.1, 0.07));
}

/** Needs you: two gentle falling notes. */
export function ping() {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.02;
  note(c, 880, t, 0.5, 0.06);
  note(c, 659.3, t + 0.16, 0.7, 0.06);
}
