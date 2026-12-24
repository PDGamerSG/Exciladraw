import { EventEmitter } from "node:events";
import { z } from "zod";
import { joinRoomName, MAX_IMPORT_SHAPES, ShapeSchema, splitRoomName, type Shape } from "@repo/common/types";
import { diagramFromText, editDiagram, textFromDiagram, type DiagramEdit } from "@repo/common/diagram";
import { fromExcalidraw, isExcalidraw, toExcalidraw } from "@repo/common/excalidraw";
import { prismaClient } from "@repo/db/client";
import { pngOf, svgOf, type Look } from "./picture";

/* Everything an agent can do to a diagram. The REST routes and the MCP tools are
   both thin wrappers over these, so the two always behave the same. */

/** A problem the caller can fix, with the words to say so. */
export class RequestError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}

/** Changes made here, for whoever is showing the board live. */
export type BoardChange = { roomId: number; erased: string[]; shapes: Shape[] };
export const boardChanges = new EventEmitter<{ change: [BoardChange] }>();

const SITE_URL = (process.env.SITE_URL || (process.env.NODE_ENV === "production" ? "https://exciladraw.pallabdas.me" : "http://localhost:3000")).replace(/\/$/, "");
const urlOf = (id: number) => `${SITE_URL}/canvas/${id}`;

const label = z.string().min(1).max(2000);
export const EditSchema = z.discriminatedUnion("op", [
    z.object({ op: z.literal("set_text"), find: label, text: label }),
    z.object({ op: z.literal("remove"), find: label }),
    z.object({ op: z.literal("connect"), from: label, to: label, label: z.string().max(500).optional(), dashed: z.boolean().optional() }),
    z.object({ op: z.literal("disconnect"), from: label, to: label }),
    z.object({
        op: z.literal("add_box"), text: label, near: label.optional(), side: z.enum(["right", "left", "above", "below"]).optional(),
        shape: z.enum(["rect", "diamond", "circle"]).optional(), dashed: z.boolean().optional()
    })
]) satisfies z.ZodType<DiagramEdit>;

export const ContentSchema = z.object({
    text: z.string().max(100_000).optional().describe("A Mermaid flowchart, for example: flowchart LR\\n a[Browser] --> b[API]"),
    shapes: z.array(ShapeSchema).max(MAX_IMPORT_SHAPES).optional().describe("Raw shapes, for exact control. Leave out when sending text."),
    excalidraw: z.custom<unknown>().optional().describe("An Excalidraw file or clipboard, kept exactly as drawn")
});

const title = z.string().trim().min(1).max(75);
const section = z.string().trim().max(40);
export const NewDiagramSchema = ContentSchema.extend({ title, section: section.optional() });
export const ChangeDiagramSchema = ContentSchema.extend({ title: title.optional(), section: section.optional() });
export const EditsSchema = z.object({ edits: z.array(EditSchema).min(1).max(100) });

function shapesFrom({ text, shapes, excalidraw }: z.infer<typeof ContentSchema>): Shape[] | null {
    if ([text, shapes, excalidraw].filter((part) => part !== undefined).length > 1) {
        throw new RequestError(400, "Send one of text, shapes or excalidraw, not several.");
    }
    if (shapes) return shapes;
    if (excalidraw !== undefined) {
        if (!isExcalidraw(excalidraw)) throw new RequestError(400, 'excalidraw: expected a drawing with "type": "excalidraw" and an "elements" list.');
        const converted = fromExcalidraw(excalidraw).shapes;
        const bad = converted.findIndex((shape) => !ShapeSchema.safeParse(shape).success);
        if (bad >= 0) throw new RequestError(400, `excalidraw: element ${bad + 1} could not be read.`);
        return converted;
    }
    if (text === undefined) return null;
    try {
        return diagramFromText(text);
    } catch (e) {
        throw new RequestError(400, e instanceof Error ? e.message : "That text could not be read as a flowchart.");
    }
}

function nameOf(title: string, inSection = "") {
    const name = joinRoomName(inSection, title);
    return name.length < 3 ? `${name} diagram` : name;
}

async function open(userId: string, id: number) {
    const room = Number.isInteger(id)
        ? await prismaClient.room.findFirst({ where: { id, members: { some: { userId } } }, select: { id: true, slug: true, adminId: true } })
        : null;
    if (!room) throw new RequestError(404, "No diagram with that id. List the diagrams to see the ids.");
    return room;
}

export function parseShapes(rows: { shapeId: string | null; message: string }[]): Shape[] {
    return rows.flatMap((row) => {
        try {
            const shape = JSON.parse(row.message)?.shape;
            // rows older than shape ids keep theirs beside the drawing
            const parsed = ShapeSchema.safeParse({ ...shape, id: shape?.id ?? row.shapeId });
            return parsed.success ? [parsed.data] : [];
        } catch {
            return [];
        }
    });
}

async function shapesOf(roomId: number) {
    return parseShapes(await prismaClient.chat.findMany({ where: { roomId }, orderBy: { id: "asc" }, take: 5000, select: { shapeId: true, message: true } }));
}

/** Stores the difference between two versions, and tells anyone watching. */
async function store(userId: string, roomId: number, before: Shape[], after: Shape[], wipe = false) {
    // a full replacement clears every row, so nothing is left to update in place
    const old = new Map(wipe ? [] : before.map((shape) => [shape.id, shape]));
    const kept = new Set(after.map((shape) => shape.id));
    const erased = before.filter((shape) => !kept.has(shape.id)).map((shape) => shape.id);
    const added = after.filter((shape) => !old.has(shape.id));
    const changed = after.filter((shape) => old.has(shape.id) && old.get(shape.id) !== shape);
    if (after.length > MAX_IMPORT_SHAPES) throw new RequestError(400, `A diagram holds up to ${MAX_IMPORT_SHAPES} shapes.`);

    await prismaClient.$transaction([
        prismaClient.chat.deleteMany({ where: wipe ? { roomId } : { roomId, shapeId: { in: erased } } }),
        ...changed.map((shape) => prismaClient.chat.updateMany({ where: { roomId, shapeId: shape.id }, data: { message: JSON.stringify({ shape }) } })),
        prismaClient.chat.createMany({ data: added.map((shape) => ({ roomId, shapeId: shape.id, message: JSON.stringify({ shape }), userId })), skipDuplicates: true })
    ]);
    boardChanges.emit("change", { roomId, erased, shapes: [...changed, ...added] });
}

const isNameTaken = (e: unknown) => typeof e === "object" && e !== null && "code" in e && e.code === "P2002"
    && JSON.stringify((e as { meta?: unknown }).meta ?? "").includes("slug");

/** Creates a board already holding its shapes, numbering the name if it is taken. */
export async function createRoom(userId: string, name: string, shapes: Shape[]) {
    for (let copy = 1; copy <= 20; copy++) {
        try {
            return await prismaClient.room.create({
                data: {
                    slug: copy === 1 ? name : `${name.slice(0, 115)} ${copy}`,
                    adminId: userId,
                    members: { create: { userId } },
                    chats: { createMany: { data: shapes.map((shape) => ({ shapeId: shape.id, message: JSON.stringify({ shape }), userId })) } }
                }
            });
        } catch (e) {
            if (!isNameTaken(e)) throw e;
        }
    }
    throw new RequestError(409, "A board already exists with this name");
}

/* ── the operations ────────────────────────────────────────────────────── */

export async function listDiagrams(userId: string, filter: { section?: string; search?: string } = {}) {
    const rooms = await prismaClient.room.findMany({
        where: { members: { some: { userId } } }, orderBy: { id: "desc" },
        select: { id: true, slug: true, _count: { select: { chats: true } } }
    });
    const words = (filter.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    return rooms.map((room) => ({ id: room.id, ...splitRoomName(room.slug), shapes: room._count.chats, url: urlOf(room.id) }))
        .filter((d) => (!filter.section || d.section.toLowerCase() === filter.section.toLowerCase())
            && words.every((word) => `${d.section} ${d.title}`.toLowerCase().includes(word)));
}

export async function readDiagram(userId: string, id: number, extra?: "shapes" | "excalidraw") {
    const room = await open(userId, id);
    const shapes = await shapesOf(room.id);
    return {
        id: room.id, ...splitRoomName(room.slug), url: urlOf(room.id),
        text: shapes.length ? textFromDiagram(shapes) : "", ...(extra === "shapes" && { shapes }),
        ...(extra === "excalidraw" && { excalidraw: toExcalidraw(shapes) })
    };
}

/** A diagram as a picture, for looking at the layout and not only the words. */
export async function pictureOf(userId: string, id: number, format: "png" | "svg", look: Look) {
    const room = await open(userId, id);
    const shapes = await shapesOf(room.id);
    const picture = format === "png" ? pngOf(shapes, look) : svgOf(shapes, look);
    if (!picture) throw new RequestError(404, "This diagram is empty, so there is no picture of it.");
    return picture;
}

export async function createDiagram(userId: string, input: z.infer<typeof NewDiagramSchema>) {
    const room = await createRoom(userId, nameOf(input.title, input.section), shapesFrom(input) ?? []);
    return { id: room.id, ...splitRoomName(room.slug), url: urlOf(room.id) };
}

export async function changeDiagram(userId: string, id: number, input: z.infer<typeof ChangeDiagramSchema>) {
    const room = await open(userId, id);
    const shapes = shapesFrom(input);
    const now = splitRoomName(room.slug);
    let slug = room.slug;
    if (input.title !== undefined || input.section !== undefined) {
        if (room.adminId !== userId) throw new RequestError(403, "Only the person who made this diagram can rename it.");
        slug = nameOf(input.title ?? now.title, input.section ?? now.section);
        try {
            if (slug !== room.slug) await prismaClient.room.update({ where: { id: room.id }, data: { slug } });
        } catch (e) {
            if (isNameTaken(e)) throw new RequestError(409, "A board already exists with this name");
            throw e;
        }
    }
    if (shapes) await store(userId, room.id, await shapesOf(room.id), shapes, true);
    return { id: room.id, ...splitRoomName(slug), url: urlOf(room.id) };
}

export async function applyEdits(userId: string, id: number, edits: DiagramEdit[]) {
    const room = await open(userId, id);
    const before = await shapesOf(room.id);
    let after: Shape[];
    try {
        after = editDiagram(before, edits);
    } catch (e) {
        // nothing has been stored yet, so a bad edit never leaves half a change
        throw new RequestError(400, `${e instanceof Error ? e.message : "That edit could not be made."} Nothing was changed.`);
    }
    await store(userId, room.id, before, after);
    return { id: room.id, ...splitRoomName(room.slug), url: urlOf(room.id), text: textFromDiagram(after) };
}
