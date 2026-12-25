// Whether the user is pressing something. Until they let go, and the click has been dealt with, nothing on the page changes.
let down = false; let press = 0;
const waiting = new Set<() => void>();
/** A tap's click comes in a task of its own, shortly after the finger is lifted. */
const TAP_MS = 350;

function start() { down = true; press++; }
function end(ms = 0) {
  const mine = press;
  setTimeout(() => { if (!down || press !== mine) return; down = false; for (const fn of [...waiting]) { waiting.delete(fn); fn(); } }, ms);
}
export const isPressed = () => down;
/** Resolves once nothing is pressed. What follows in the same task cannot fall into a press. */
export const released = () => (down ? new Promise<void>((r) => { waiting.add(r); }) : Promise.resolve());

if (typeof window !== 'undefined') {
  const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => addEventListener(type, fn, true);
  on('pointerdown', (e) => { if (e.button === 0) start(); });
  on('pointerup', (e) => end(e.pointerType === 'mouse' ? 0 : TAP_MS));
  on('click', () => end()); on('pointercancel', () => end()); on('contextmenu', () => end()); 
  on('blur', (e) => { if (e.target === window) end(); }); // not that of a field, which a press on something else causes
  on('change', (e) => { if ((e.target as Element).matches('select')) end(); }); // its list may keep the release to itself
  on('pointermove', (e) => { if (down && e.pointerType === 'mouse' && e.buttons === 0) end(); }); // let go where the page did not hear it
  on('keydown', (e) => { if (e.key === ' ' && !e.repeat) start(); }); // a button acts when the space bar comes up
  on('keyup', () => end());
}
