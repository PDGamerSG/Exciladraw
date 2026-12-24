import {z} from "zod";

// the sign in / sign up form collects an email address, and it is stored as
// the user's email — a 20 character cap rejected most real addresses
const email = z.email().max(255);
const password = z.string().min(6).max(100);

export const CreateUserSchema = z.object({
    username: email,
    password,
    name: z.string().min(1).max(50)
})

export const SigninSchema = z.object({
    username: email,
    password: z.string()
})

export const ChangePasswordSchema = z.object({
    currentPassword: z.string().min(1).max(100),
    newPassword: z.string().min(12, "Use at least 12 characters for your new password.")
        .max(72, "Keep your new password within 72 bytes.")
        .refine((value) => new TextEncoder().encode(value).length <= 72, "Keep your new password within 72 bytes."),
});

// a board's name can carry the section it is filed under, as "Section / Title".
// keeping that in the name means sections need no schema change, and a board
// keeps its place when it is shared or exported
const roomName = z.string().trim().min(3).max(120);

export const CreateRoomSchema = z.object({ name: roomName })
export const RenameRoomSchema = CreateRoomSchema;

const SECTION_SEPARATOR = " / ";

export function splitRoomName(name: string): { section: string; title: string } {
    const at = name.indexOf(SECTION_SEPARATOR);
    if (at <= 0) return { section: "", title: name };
    return { section: name.slice(0, at).trim(), title: name.slice(at + SECTION_SEPARATOR.length).trim() };
}

export function joinRoomName(section: string, title: string) {
    // a separator inside the section would move part of it into the title
    const clean = section.trim().replace(/\s*\/\s*/g, " - ");
    return clean ? `${clean}${SECTION_SEPARATOR}${title.trim()}` : title.trim();
}

export const JoinRoomSchema = z.object({
    inviteCode: z.string().min(1).max(64)
})

/* ── shapes ──────────────────────────────────────────────────────────────
   the websocket server persists whatever the client draws, so the shape is
   validated here rather than trusted. both ends import these schemas, which
   keeps the wire format and the renderer from drifting apart. */

const hexColor = z.string().regex(/^(transparent|#[0-9a-fA-F]{3,8})$/);

export const ShapeStyleSchema = z.object({
    strokeColor: hexColor,
    fillColor: hexColor,
    strokeWidth: z.number().min(0).max(64),
    strokeStyle: z.enum(["solid", "dashed", "dotted"]),
    edges: z.enum(["sharp", "round"]),
    opacity: z.number().min(0).max(100),
    // 0 or absent is a clean line, 1 and up is increasingly hand-drawn
    roughness: z.number().min(0).max(3).optional(),
    fillStyle: z.enum(["solid", "hachure", "cross-hatch"]).optional(),
    // which colours were chosen for light paper, so the dark theme has to
    // invert them. drawings brought over from Excalidraw are all like this
    paperInk: z.enum(["stroke", "fill", "both"]).optional()
});

const finite = z.number().finite();
const point = z.object({ x: finite, y: finite });
const shapeId = z.string().min(1).max(64);
const base = {
    id: shapeId,
    style: ShapeStyleSchema.optional(),
    // outermost group last
    groups: z.array(shapeId).max(16).optional(),
    // paint order; shapes with the same z keep the order they were drawn in
    z: finite.optional()
};
const box = { x: finite, y: finite, width: finite, height: finite };
const arrowhead = z.enum(["none", "arrow", "triangle", "dot", "bar"]);
const segment = {
    startX: finite, startY: finite, endX: finite, endY: finite,
    // the bends between the two ends, in order
    mid: z.array(point).max(1000).optional(),
    startHead: arrowhead.optional(),
    endHead: arrowhead.optional(),
    // the shapes each end is attached to, so it follows them when they move
    startId: shapeId.optional(),
    endId: shapeId.optional()
};

export const ShapeSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("rect"), ...base, ...box }),
    z.object({ type: z.literal("diamond"), ...base, ...box }),
    z.object({
        type: z.literal("circle"), ...base,
        centerX: finite, centerY: finite, radiusX: finite, radiusY: finite
    }),
    z.object({ type: z.literal("line"), ...base, ...segment }),
    z.object({ type: z.literal("arrow"), ...base, ...segment }),
    z.object({
        type: z.literal("text"), ...base, x: finite, y: finite, text: z.string().max(5000), fontSize: finite,
        font: z.enum(["hand", "sans", "mono"]).optional(),
        align: z.enum(["left", "center", "right"]).optional(),
        lineHeight: z.number().min(0.5).max(4).optional(),
        // measured when the text was set, so bounds do not depend on a font
        // having loaded yet
        width: finite.optional(),
        // the shape this labels, and what was typed before it was wrapped to fit
        containerId: shapeId.optional(),
        raw: z.string().max(5000).optional()
    }),
    // a stroke is capped so one runaway drag cannot store an unbounded blob
    z.object({ type: z.literal("pencil"), ...base, points: z.array(point).min(2).max(5000) })
]);

export type Shape = z.infer<typeof ShapeSchema>;
export type ShapeStyle = z.infer<typeof ShapeStyleSchema>;

export const MAX_IMPORT_SHAPES = 5000;

/** Creates a board with its contents in one request. */
export const ImportRoomSchema = z.object({
    name: roomName,
    shapes: z.array(ShapeSchema).max(MAX_IMPORT_SHAPES)
});

/* ── websocket protocol ─────────────────────────────────────────────────── */

const roomId = z.union([z.string(), z.number()]).transform(String);

export const ClientMessageSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("join_room"), roomId }),
    z.object({ type: z.literal("leave_room"), roomId }),
    z.object({ type: z.literal("draw"), roomId, shape: ShapeSchema }),
    // a moved or restyled shape replaces its own row rather than appending a
    // second copy of itself to the room's history
    z.object({ type: z.literal("update"), roomId, shapes: z.array(ShapeSchema).min(1).max(200) }),
    z.object({ type: z.literal("erase"), roomId, shapeIds: z.array(z.string().max(64)).min(1).max(200) }),
    z.object({ type: z.literal("cursor"), roomId, x: finite, y: finite })
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;
