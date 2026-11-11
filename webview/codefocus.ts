/**
 * Codebase focus mode: the Codebase card fills the dashboard (other widgets hidden) for the views
 * that need room (Hotspots, Insights, Disk). Files always open in native VS Code editors.
 * The pulsing icon in the card header, or Esc, shrinks it back.
 */

let full = false;

export const isCodeFull = () => full;

export function setCodeFull(on: boolean) {
  full = on;
  const card = document.getElementById('w-code');
  if (!card) return;
  card.classList.toggle('full', full);
  document.body.classList.toggle('code-full', full);
  const t = document.getElementById('code-toggle');
  if (t) {
    t.innerHTML = `<i class="codicon codicon-${full ? 'screen-normal' : 'screen-full'}"></i>`;
    t.title = full ? 'Shrink back to the dashboard (Esc)' : 'Expand the codebase';
    t.classList.toggle('blink', full);
  }
}
