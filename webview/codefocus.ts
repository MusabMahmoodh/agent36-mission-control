/**
 * Widget focus: one widget takes the whole dashboard (the others stay underneath, out of the way).
 * Every card has an expand button in its header; Esc, or the same button, shrinks it back.
 * The Codebase card uses it for the views that need room (Hotspots, Insights, Disk).
 */

let focused: string | null = null;

export const focusedWidget = () => focused;
export const isCodeFull = () => focused === 'w-code';

export function setFocus(id: string | null) {
  if (focused && focused !== id) document.getElementById(focused)?.classList.remove('w-full');
  focused = id;
  const el = id ? document.getElementById(id) : null;
  if (id && !el) focused = null;
  el?.classList.add('w-full');
  document.body.classList.toggle('w-focus', !!focused);
  if (el) el.scrollTop = 0;
}

export const toggleFocus = (id: string) => setFocus(focused === id ? null : id);
export const setCodeFull = (on: boolean) => setFocus(on ? 'w-code' : isCodeFull() ? null : focused);
