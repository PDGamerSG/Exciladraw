import { api } from "./api";
import { shapesFromRows, type ChatRow } from "@/draw/http";
import type { Shape } from "@/draw/types";

export type Room = {
    id: number;
    slug: string;
    isAdmin: boolean;
    memberCount: number;
    shapeCount: number;
    /** Changes whenever anything on the board does. */
    revision?: string;
    inviteCode?: string;
};

const KEY = "exciladraw-rooms";

/**
 * The list as it was last time, shown straight away while the real one is
 * fetched. It belongs to one person, so nobody else's list can appear.
 */
export function savedRooms(userId: string | null): Room[] | null {
    if (!userId) return null;
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
        return saved?.userId === userId && Array.isArray(saved.rooms) ? saved.rooms : null;
    } catch {
        return null;
    }
}

export function saveRooms(userId: string | null, rooms: Room[]) {
    try { localStorage.setItem(KEY, JSON.stringify({ userId, rooms })); } catch { /* it loads from the server instead */ }
}

export function forgetRooms() {
    try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
}

export async function fetchRooms(): Promise<Room[]> {
    const { data } = await api.get<{ rooms: Room[] }>("/room");
    return data.rooms ?? [];
}

let waiting = new Map<number, { resolve: (shapes: Shape[]) => void; reject: (reason: unknown) => void }[]>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** Fetches a board's shapes, gathering requests made together into one. */
export function fetchContents(roomId: number): Promise<Shape[]> {
    return new Promise((resolve, reject) => {
        waiting.set(roomId, [...(waiting.get(roomId) ?? []), { resolve, reject }]);
        timer ??= setTimeout(() => {
            const batch = [...waiting];
            waiting = new Map();
            timer = undefined;
            for (let i = 0; i < batch.length; i += 20) void send(batch.slice(i, i + 20));
        }, 30);
    });
}

async function send(batch: [number, { resolve: (shapes: Shape[]) => void; reject: (reason: unknown) => void }[]][]) {
    try {
        const { data } = await api.get<{ contents: Record<string, ChatRow[]> }>("/room/contents", { params: { ids: batch.map(([id]) => id).join(",") } });
        for (const [id, askers] of batch) for (const { resolve } of askers) resolve(shapesFromRows(data.contents[id] ?? []));
    } catch (e) {
        for (const [, askers] of batch) for (const { reject } of askers) reject(e);
    }
}
