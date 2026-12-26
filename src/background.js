// Work that nobody waits for: started from a timer, an event of cc or a page that opened.
const said = new Map(); // what → the error it ended in last

/** Runs `work`, whose errors end in the log and nowhere else: the backend goes on. An error that repeats is logged once, until the work went well again. `what` names the work and what it is about. */
export async function background(what, work) {
  try { await work(); said.delete(what); } catch (e) {
    if (said.get(what) === e.message) return;
    said.set(what, e.message);
    console.error(`${what}:`, e.code ? e.message : e); // one without a code is a mistake in the program: with its stack
  }
}
