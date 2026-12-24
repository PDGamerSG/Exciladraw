import { ClientMessageSchema } from "@repo/common/types";
import type { Shape } from "./types";

export type ConnectionState = "connecting" | "live" | "offline" | "denied";

const BACKOFF = [500, 1000, 2000, 4000, 8000];
/** How long an edit is kept after sending, in case the socket was already dead. */
const RECENT_MS = 45_000;

/**
 * The board's line to the server. It outlives any single socket: edits made
 * while the connection is down are held and delivered when it returns, so a
 * dropped network never costs you a stroke or your place on the canvas.
 */
export class BoardConnection extends EventTarget {
    /** Always writable: edits made offline are queued rather than refused. */
    readonly readyState = 1;
    state: ConnectionState = "connecting";

    private socket: WebSocket | null = null;
    private joined = false;
    private queue: string[] = [];
    private recent: { at: number; data: string }[] = [];
    private attempt = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private closed = false;

    constructor(private url: () => string | null, private roomId: string) {
        super();
        if (typeof window !== "undefined") window.addEventListener("online", this.retryNow);
        this.connect();
    }

    get pending() { return this.queue.length; }

    private setState(state: ConnectionState) {
        this.state = state;
        this.dispatchEvent(new Event("state"));
    }

    private connect() {
        const url = this.url();
        if (!url) { this.setState("denied"); return; }
        const socket = new WebSocket(url);
        this.socket = socket;
        const join = () => {
            if (this.closed || this.joined || this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
            socket.send(JSON.stringify({ type: "join_room", roomId: this.roomId }));
            // asking again is harmless, and covers a server too busy to hear
            setTimeout(join, 2500);
        };
        socket.onopen = join;
        socket.onmessage = (event) => {
            if (!this.joined) {
                let message: { type?: string } = {};
                try { message = JSON.parse(event.data); } catch { /* not for us */ }
                if (message.type === "error") { this.closed = true; socket.close(); this.setState("denied"); return; }
                if (message.type === "joined") this.onJoined();
            }
            this.dispatchEvent(new MessageEvent("message", { data: event.data }));
        };
        socket.onclose = (event) => {
            if (this.closed || this.socket !== socket) return;
            this.joined = false;
            if (event.code === 4001) { this.closed = true; this.setState("denied"); return; }
            this.setState("offline");
            this.timer = setTimeout(() => this.connect(), BACKOFF[Math.min(this.attempt++, BACKOFF.length - 1)]);
        };
    }

    private onJoined() {
        this.joined = true;
        const reconnected = this.attempt > 0;
        this.attempt = 0;
        // what went out just before a drop may never have arrived. every edit
        // is safe to repeat, so it is simply sent again
        const resend = reconnected ? this.recent.filter((r) => Date.now() - r.at < RECENT_MS).map((r) => r.data) : [];
        this.recent = [];
        const waiting = [...resend, ...this.queue];
        this.queue = [];
        for (const data of waiting) this.deliver(data);
        this.setState("live");
        if (reconnected) this.dispatchEvent(new Event("reconnected"));
    }

    private deliver(data: string) {
        this.socket!.send(data);
        const now = Date.now();
        this.recent.push({ at: now, data });
        while (this.recent.length && now - this.recent[0]!.at > RECENT_MS) this.recent.shift();
    }

    send(data: string) {
        const cursor = data.startsWith('{"type":"cursor"');
        if (this.joined && this.socket?.readyState === WebSocket.OPEN) {
            if (cursor) this.socket.send(data); else this.deliver(data);
            return;
        }
        if (cursor) return;
        this.queue.push(data);
        this.dispatchEvent(new Event("state"));
    }

    /** Edits the server may not have stored yet: the shape, or null if erased. */
    unconfirmed(): Map<string, Shape | null> {
        const edits = new Map<string, Shape | null>();
        for (const data of [...this.recent.map((r) => r.data), ...this.queue]) {
            const parsed = ClientMessageSchema.safeParse(JSON.parse(data));
            if (!parsed.success) continue;
            const message = parsed.data;
            if (message.type === "draw") edits.set(message.shape.id, message.shape);
            if (message.type === "update") for (const shape of message.shapes) edits.set(shape.id, shape);
            if (message.type === "erase") for (const id of message.shapeIds) edits.set(id, null);
        }
        return edits;
    }

    retryNow = () => {
        if (this.closed || this.state !== "offline") return;
        clearTimeout(this.timer);
        this.connect();
    };

    close() {
        this.closed = true;
        clearTimeout(this.timer);
        if (typeof window !== "undefined") window.removeEventListener("online", this.retryNow);
        this.socket?.close();
    }
}
