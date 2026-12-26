import type { Shape } from "./types";

/* The last seen contents of each board, kept in the browser. A board opens from
   here at once and catches up with the server afterwards, which matters most
   when the server has been asleep and takes most of a minute to answer. */

const NAME = "exciladraw";
const STORE = "boards";

function open(): Promise<IDBDatabase | null> {
    return new Promise((resolve) => {
        if (typeof indexedDB === "undefined") return resolve(null);
        try {
            const request = indexedDB.open(NAME, 1);
            request.onupgradeneeded = () => request.result.createObjectStore(STORE);
            request.onsuccess = () => resolve(request.result);
            // storage can be blocked; the board still works, just without a head start
            request.onerror = request.onblocked = () => resolve(null);
        } catch {
            resolve(null);
        }
    });
}

let database: Promise<IDBDatabase | null> | undefined;

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await (database ??= open());
    if (!db) return undefined;
    return new Promise((resolve) => {
        try {
            const request = action(db.transaction(STORE, mode).objectStore(STORE));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => resolve(undefined);
        } catch {
            resolve(undefined);
        }
    });
}

/** `revision` is the server's fingerprint of what is drawn, when it is known. */
export type CachedBoard = { shapes: Shape[]; revision?: string };

export async function readCache(roomId: string): Promise<CachedBoard | undefined> {
    const entry = await run<CachedBoard | Shape[]>("readonly", (store) => store.get(roomId));
    return Array.isArray(entry) ? { shapes: entry } : entry;
}
export const writeCache = (roomId: string, shapes: Shape[], revision?: string) =>
    run("readwrite", (store) => store.put({ shapes, revision } satisfies CachedBoard, roomId));
export const dropCache = (roomId: string) => run("readwrite", (store) => store.delete(roomId));
/**
 * Signing out must not leave private boards readable on a shared computer.
 * Their keys are numbers, which sort before the scratch drawing: that one was
 * made without an account and has no other copy, so it stays.
 */
export const clearCache = () => run("readwrite", (store) => store.delete(IDBKeyRange.upperBound("scratch", true)));
