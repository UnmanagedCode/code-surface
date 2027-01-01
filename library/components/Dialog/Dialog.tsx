import { useRef, useState } from 'react';
import { Dialog as Radix } from 'radix-ui';
import { Dock, SendStatus, useSurface } from '@surface/kit';
import { cn } from '@surface/ui';

/** Opens by its trigger, or from state with `open` and `onOpenChange`. */
export function Dialog({ modal = true, ...props }) {
  if (!modal) throw new Error('A Dialog always covers the page: leave out "modal". What should stay beside the page goes in a <Dock> or in the page itself.');
  // Radix's own modal mode would also freeze what the page lays over a dialog. The layer makes what is under it take no input.
  return <Radix.Root {...props} modal={false} />;
}
export const DialogTrigger = (props) => <Radix.Trigger {...props} />;
export const DialogClose = (props) => <Radix.Close {...props} />;

const FADE = 'data-[state=open]:animate-in data-[state=closed]:animate-out duration-200';
const MIDDLE = 'top-[50%] left-[50%] max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] rounded-xl border data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 sm:max-w-lg';
const RIGHT = 'inset-y-0 right-0 h-full w-[85%] border-l pb-[env(safe-area-inset-bottom)] data-[state=open]:slide-in-from-right data-[state=closed]:slide-out-to-right sm:max-w-sm';

/** In the middle, or with `side="right"` a panel at the edge. `className` is for the frame, such as `sm:max-w-2xl` for its width. */
export function DialogContent({ side, children, showCloseButton = true, onOpenAutoFocus, onCloseAutoFocus, onInteractOutside, onEscapeKeyDown, ...props }) {
  if (side !== undefined && side !== 'right') throw new Error(`DialogContent has no side ${JSON.stringify(side)}. Give "right" for a panel at the right edge, or leave it out for the middle.`);
  const opener = useRef(null); const body = useRef(null); const backdrop = useRef(null);
  // The session's page and the comment box of Point lie over a dialog: a key or a press meant for them leaves it open.
  const above = useSurface((s) => !!(s.dialog || s.pointed));
  // The content has the focus and not its first field, so that no keyboard pops up on a phone.
  const onOpen = (e) => { onOpenAutoFocus?.(e); if (!e.defaultPrevented) { e.preventDefault(); body.current.focus(); } };
  // Radix gives the focus back to a trigger only. Where the user is by now, it stays.
  const onClose = (e) => { onCloseAutoFocus?.(e); if (e.defaultPrevented) return; const free = document.activeElement === document.body; if (!free || opener.current?.isConnected) e.preventDefault(); if (free) opener.current?.focus({ preventScroll: true }); };
  const onOutside = (e) => { onInteractOutside?.(e); if (e.target !== backdrop.current) e.preventDefault(); };
  const onEscape = (e) => { onEscapeKeyDown?.(e); if (above) e.preventDefault(); };
  // Radix draws the frame only while it is open. With the layer inside of it, the one opened last lies on top.
  return <Radix.Content {...props} asChild onOpenAutoFocus={onOpen} onCloseAutoFocus={onClose} onInteractOutside={onOutside} onEscapeKeyDown={onEscape}>
    <Frame {...{ side, showCloseButton, opener, body, backdrop, above }}>{children}</Frame></Radix.Content>;
}
function Frame({ side, showCloseButton, opener, body, backdrop, above, className, children, onKeyDown, ...props }) {
  useState(() => { opener.current = globalThis.document?.activeElement; }); // before anything in here can take the focus
  // Radix keeps Tab in the frame, but not backwards from the content, which has the focus at first; and Tab must reach what lies above.
  const onKey = (e) => { if (e.key === 'Tab' && e.shiftKey && (e.target === body.current || e.target === e.currentTarget)) e.preventDefault(); else if (!above || e.key !== 'Tab') onKeyDown?.(e); };
  return <Dock edge="over">
    <div ref={backdrop} data-state={props['data-state']} className={cn('fixed inset-0 z-50 bg-black/40 data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0', FADE)} />
    <div {...props} onKeyDown={onKey} className={cn('fixed z-50 flex flex-col bg-background shadow-xl outline-none', FADE, side ? RIGHT : MIDDLE, className)}>
      <div ref={body} tabIndex={-1} className="grid min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto p-6 break-words outline-none max-[360px]:p-4">{children}</div>
      {/* The dialog is centred, so a line about a send that wraps anew should not change its height: it always has room for two lines, with that much less padding below. Large text takes more, and the dialog grows. */}
      <div className="max-h-1/2 flex-none overflow-y-auto px-6 pb-6 empty:hidden has-[.sent-line]:pb-2 max-[360px]:px-4 [&_.sent-line]:min-h-8 [&_.sent-line]:leading-4"><SendStatus /></div>
      {showCloseButton && <Radix.Close data-ui aria-label="Close" className="absolute top-3 right-3 z-2 grid size-9 cursor-pointer place-content-center rounded-md bg-background text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">
        <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12" /></svg></Radix.Close>}
    </div>
  </Dock>;
}

export const DialogHeader = ({ className, ...props }) => <div {...props} className={cn('flex flex-col gap-1.5 text-left', className)} />;
export const DialogFooter = ({ className, ...props }) => <div {...props} className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end', className)} />;
/** Every dialog needs one: it is its name for a screen reader. It leaves room for the close button. */
export const DialogTitle = ({ className, ...props }) => <Radix.Title {...props} className={cn('pr-8 text-lg leading-tight font-semibold', className)} />;
export const DialogDescription = ({ className, ...props }) => <Radix.Description {...props} className={cn('text-sm text-muted-foreground', className)} />;
