import { readCache } from "./cache";
import type { ConnectionState } from "./connection";

/** Where the drawing made without an account is kept in this browser. */
export const SCRATCH = "scratch";

/**
 * Stands in for the server on the board anyone can draw on without an account.
 * Edits go to other tabs with the same board open, so that one tab saving
 * cannot throw away what was drawn in another.
 */
export class ScratchConnection extends EventTarget {
    readonly readyState = 1;
    readonly state: ConnectionState = "live";
    readonly pending = 0;
    private tabs = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("exciladraw-scratch");

    constructor() {
        super();
        if (this.tabs) this.tabs.onmessage = (event) => { this.dispatchEvent(new MessageEvent("message", { data: event.data })); };
    }

    send(data: string) {
        if (!data.startsWith('{"type":"cursor"')) this.tabs?.postMessage(data);
    }

    async stored() {
        return (await readCache(SCRATCH))?.shapes ?? [];
    }

    close() {
        this.tabs?.close();
    }
}
