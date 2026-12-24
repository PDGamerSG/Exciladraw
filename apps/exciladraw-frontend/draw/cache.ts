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

export const readCache = (roomId: string) => run<Shape[]>("readonly", (store) => store.get(roomId));
export const writeCache = (roomId: string, shapes: Shape[]) => run("readwrite", (store) => store.put(shapes, roomId));
export const dropCache = (roomId: string) => run("readwrite", (store) => store.delete(roomId));
/** Signing out must not leave private boards readable on a shared computer. */
export const clearCache = () => run("readwrite", (store) => store.clear());
