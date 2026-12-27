// What Escape closes of what the page lays over a surface: one thing for each press.
import { getState, setState } from './page';
import { closeComment } from './point';

/** Starts on the page; the result stops it. It captures on `window`, so it comes before Radix, which captures on `document`. */
export function watchEscape(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || document.querySelector('dialog:modal')) return; // the browser closes a modal
    const { dialog, point, pointed } = getState(); const at = document.activeElement;
    if (dialog) setState({ dialog: null });
    else if (point) setState({ point: false });
    else if (pointed && (!at || at === document.body || at.closest('.pointed'))) closeComment({ cancel: true }); // elsewhere it belongs to that field or popup
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  };
  addEventListener('keydown', onKey, true);
  return () => removeEventListener('keydown', onKey, true);
}
