import * as drafts from './drafts';
import { useStable } from './page';
/** What a Send would carry now. */
export const usePending = () => useStable(drafts.subscribe, drafts.pending);
