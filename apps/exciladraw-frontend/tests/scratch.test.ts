import assert from "node:assert/strict";
import { test } from "node:test";
import { CreateRoomSchema } from "@repo/common/types";
import { Board } from "../draw/Board";
import { parseDocument } from "../draw/document";
import { SCRATCH, ScratchConnection } from "../draw/scratch";
import type { Shape } from "../draw/types";
import { api } from "../lib/api";
import { createBoard } from "../lib/rooms";

class CanvasStub extends EventTarget {
    style = {};
    getContext() { return {}; }
}

test("the scratch board opens without a server and keeps other tabs in step", async () => {
    const original = { window: globalThis.window, getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
    const adapter = api.defaults.adapter;
    Object.assign(globalThis, {
        window: new EventTarget(), getComputedStyle: () => ({ fontFamily: "sans-serif" }),
        requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    });
    let requests = 0;
    api.defaults.adapter = async () => { requests++; throw new Error("no server"); };
    const sockets = [new ScratchConnection(), new ScratchConnection()];
    const boards: Board[] = [];
    try {
        for (const socket of sockets) {
            const error = await new Promise<string | undefined>((resolve) => {
                boards.push(new Board(new CanvasStub() as unknown as HTMLCanvasElement, SCRATCH, socket, { onLoad: resolve }));
            });
            assert.equal(error, undefined);
        }
        const arrived = new Promise((resolve) => sockets[1]!.addEventListener("message", resolve, { once: true }));
        const box: Shape = { type: "rect", id: "box", x: 0, y: 0, width: 40, height: 40 };
        boards[0]!.insertShapes([box]);
        await arrived;
        assert.equal(parseDocument(boards[1]!.toDocument()).length, 1);
        assert.equal(requests, 0);
    } finally {
        for (const board of boards) board.destroy();
        for (const socket of sockets) socket.close();
        api.defaults.adapter = adapter;
        Object.assign(globalThis, original);
    }
});

test("a board can be created with no name, or a very short one", async () => {
    const adapter = api.defaults.adapter;
    const names: string[] = [];
    api.defaults.adapter = async (config) => {
        names.push(JSON.parse(config.data).name);
        return { data: { roomId: 7 }, status: 200, statusText: "OK", headers: {}, config };
    };
    try {
        assert.equal(await createBoard(), 7);
        await createBoard({ title: "   ", section: "Work" });
        await createBoard({ title: "A" });
        await createBoard({ title: " Login flow " });
    } finally {
        api.defaults.adapter = adapter;
    }
    assert.match(names[0]!, /^Untitled \d+ \w+,? \d\d:\d\d$/);
    assert.match(names[1]!, /^Work \/ Untitled /);
    assert.equal(names[3], "Login flow");
    for (const name of names) assert.ok(CreateRoomSchema.safeParse({ name }).success, name);
});
