import express, { type Express, Request, Response, NextFunction } from "express";
import { middleware, personOrAgent, rateLimit } from "./middleware";
import { signAgentKey, signSession } from "./tokens";
import {
    applyEdits, changeDiagram, ChangeDiagramSchema, createDiagram, createRoom, EditsSchema,
    listDiagrams, NewDiagramSchema, pictureOf, readDiagram, RequestError
} from "./diagrams";
import { GUIDE, handleMcp } from "./mcp";
import {
    CreateUserSchema,
    SigninSchema,
    CreateRoomSchema,
    ImportRoomSchema,
    JoinRoomSchema,
    RenameRoomSchema
} from "@repo/common/types";
import { prismaClient } from "@repo/db/client";
import cors from "cors";
import bcrypt from "bcrypt";
import { changePassword } from "./password";

/** The whole HTTP API. Listening is left to whoever mounts it. */
export const app: Express = express();

app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
// a whole diagram arrives in one body here, so this route alone gets more
// room, and only once the caller has proved who they are
app.use("/room/import", middleware, express.json({ limit: "6mb" }));
app.use("/diagrams", personOrAgent, express.json({ limit: "6mb" }));
// an unbounded body is a trivial way to exhaust memory
app.use(express.json({ limit: "1mb" }));

// express hands the handler's rejection to the error middleware only for sync
// throws, so async handlers are wrapped rather than each growing a try/catch
type Handler = (req: Request, res: Response) => Promise<unknown> | unknown;
const route = (handler: Handler) => (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
};

// visitors reach this through the site, so many people can share one address.
// attempts are counted per account from an address, with a looser cap overall
const username = (req: Request) => String(req.body?.username ?? req.userId ?? "").toLowerCase().slice(0, 255);
const perAccount = rateLimit({ windowMs: 60_000, max: 10, key: (req) => `${req.ip}|${username(req)}` });
const perAddress = rateLimit({ windowMs: 60_000, max: 120 });
const authLimiter = [perAddress, perAccount];
const agentLimiter = rateLimit({ windowMs: 60_000, max: 240, key: (req) => req.userId ?? "" });

function isNameTaken(e: unknown) {
    if (typeof e !== "object" || e === null || !("code" in e) || e.code !== "P2002") return false;
    return JSON.stringify((e as { meta?: unknown }).meta ?? "").includes("slug");
}

/** Rooms are private: everything below reads through the membership table. */
async function isMember(roomId: number, userId: string) {
    const member = await prismaClient.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId } }
    });
    return member !== null;
}

app.get("/health", (req, res) => {
    res.json({ status: "ok" });
});

app.post("/signup", ...authLimiter, route(async (req, res) => {
    const parsedData = CreateUserSchema.safeParse(req.body);
    if (!parsedData.success) {
        res.status(400).json({ message: "Incorrect inputs" });
        return;
    }

    const email = parsedData.data.username.toLowerCase();
    const hashedPassword = await bcrypt.hash(parsedData.data.password, 10);

    try {
        const user = await prismaClient.user.create({
            data: {
                email,
                password: hashedPassword,
                name: parsedData.data.name
            }
        });
        // signing the user straight in saves a redundant round trip through
        // the sign in form right after creating the account
        res.json({ userId: user.id, token: signSession(user.id), name: user.name });
    } catch (e) {
        res.status(409).json({ message: "An account with this email already exists" });
    }
}));

app.post("/signin", ...authLimiter, route(async (req, res) => {
    const parsedData = SigninSchema.safeParse(req.body);
    if (!parsedData.success) {
        res.status(400).json({ message: "Incorrect inputs" });
        return;
    }

    const user = await prismaClient.user.findFirst({
        where: { email: parsedData.data.username.toLowerCase() }
    });

    // compare against a throwaway hash when the account is missing, so a wrong
    // email and a wrong password take the same amount of time to answer
    const hash = user?.password ?? "$2b$10$M0dGpSDA9tShvo1zHyIHEuc8Zc9DAmSPMCkTZbcvT7ivmnJm25epi";
    const passwordMatch = await bcrypt.compare(parsedData.data.password, hash);

    if (!user || !passwordMatch) {
        res.status(403).json({ message: "Incorrect email or password" });
        return;
    }

    res.json({ token: signSession(user.id), name: user.name });
}));

app.post("/me/password", middleware, ...authLimiter, route(changePassword({
    findHash: async (userId) => {
        const user = await prismaClient.user.findUnique({ where: { id: userId }, select: { password: true } });
        return user?.password ?? null;
    },
    replaceHash: async (userId, previousHash, nextHash) => {
        const result = await prismaClient.user.updateMany({
            where: { id: userId, password: previousHash }, data: { password: nextHash },
        });
        return result.count === 1;
    },
})));

app.get("/me", middleware, route(async (req, res) => {
    const user = await prismaClient.user.findUnique({
        where: { id: req.userId! },
        select: { id: true, name: true, email: true }
    });
    if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
    }
    // someone who keeps coming back is never signed out; the session they
    // hold is swapped for a fresh one once it is a day old
    const stale = Date.now() - (req.issuedAt ?? 0) > 86_400_000;
    res.json({ user, ...(stale && { token: signSession(user.id) }) });
}));

/** Hands out a key that can draw but cannot sign in or change the account. */
app.post("/me/agent-key", middleware, ...authLimiter, route(async (req, res) => {
    const user = await prismaClient.user.findUnique({ where: { id: req.userId! }, select: { password: true } });
    if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
    }
    res.json({ key: signAgentKey(req.userId!, user.password) });
}));

app.post("/room", middleware, route(async (req, res) => {
    const parsedData = CreateRoomSchema.safeParse(req.body);
    if (!parsedData.success) {
        res.status(400).json({ message: "Board names are 3 to 120 characters" });
        return;
    }

    const userId = req.userId!;
    try {
        const room = await prismaClient.room.create({
            data: {
                slug: parsedData.data.name,
                adminId: userId,
                // the creator is a member like anyone else, so a single
                // membership check covers both owners and invitees
                members: { create: { userId } }
            }
        });
        res.json({ roomId: room.id, inviteCode: room.inviteCode });
    } catch (e) {
        res.status(409).json({ message: "A board already exists with this name" });
    }
}));

/**
 * Creates a board already holding its shapes. Sending them one by one over the
 * websocket costs a round trip to the database each, which for a few hundred
 * shapes is the difference between a second and a minute.
 */
app.post("/room/import", route(async (req, res) => {
    const parsedData = ImportRoomSchema.safeParse(req.body);
    if (!parsedData.success) {
        res.status(400).json({ message: "This diagram has shapes that can't be imported" });
        return;
    }

    const { name, shapes } = parsedData.data;
    const room = await createRoom(req.userId!, name, shapes);
    res.json({ roomId: room.id, name: room.slug });
}));

/** Joining is by invite code, so a guessed room id is not enough to get in. */
app.post("/room/join", middleware, route(async (req, res) => {
    const parsedData = JoinRoomSchema.safeParse(req.body);
    if (!parsedData.success) {
        res.status(400).json({ message: "Invalid invite code" });
        return;
    }

    const room = await prismaClient.room.findUnique({
        where: { inviteCode: parsedData.data.inviteCode }
    });
    if (!room) {
        res.status(404).json({ message: "That invite link is no longer valid" });
        return;
    }

    const userId = req.userId!;
    await prismaClient.roomMember.upsert({
        where: { roomId_userId: { roomId: room.id, userId } },
        create: { roomId: room.id, userId },
        update: {}
    });

    res.json({ roomId: room.id, slug: room.slug });
}));

type RoomRow = { id: number; slug: string; createAt: Date; adminId: string; inviteCode: string; members: number; shapes: number; revision: string };

/**
 * Every board, with a fingerprint of what is drawn on it. The browser keeps a
 * copy of each board and only asks again for the ones whose fingerprint moved.
 */
app.get("/room", middleware, route(async (req, res) => {
    const rooms = await prismaClient.$queryRaw<RoomRow[]>`
        SELECT r.id, r.slug, r."createAt", r."adminId", r."inviteCode",
            (SELECT count(*)::int FROM "RoomMember" m WHERE m."roomId" = r.id) AS members,
            c.shapes, c.revision
        FROM "RoomMember" me
        JOIN "Room" r ON r.id = me."roomId"
        CROSS JOIN LATERAL (
            SELECT count(*)::int AS shapes, coalesce(md5(string_agg(md5(message), '' ORDER BY id)), '') AS revision
            FROM "Chat" WHERE "roomId" = r.id
        ) c
        WHERE me."userId" = ${req.userId!}
        ORDER BY r.id DESC`;

    res.json({
        rooms: rooms.map((room) => ({
            id: room.id,
            slug: room.slug,
            createdAt: room.createAt,
            isAdmin: room.adminId === req.userId,
            memberCount: room.members,
            shapeCount: room.shapes,
            revision: room.revision,
            // only the owner can hand out the invite link
            inviteCode: room.adminId === req.userId ? room.inviteCode : undefined
        }))
    });
}));

/** What is drawn on several boards at once, so a page of previews is one request. */
app.get("/room/contents", middleware, route(async (req, res) => {
    const ids = [...new Set(String(req.query.ids ?? "").split(",").map(Number).filter(Number.isInteger))].slice(0, 40);
    const allowed = await prismaClient.roomMember.findMany({ where: { userId: req.userId!, roomId: { in: ids } }, select: { roomId: true } });
    const rows = await prismaClient.chat.findMany({
        where: { roomId: { in: allowed.map((m) => m.roomId) } }, orderBy: { id: "asc" },
        select: { id: true, roomId: true, shapeId: true, message: true }
    });
    const contents: Record<number, { id: number; shapeId: string | null; message: string }[]> = {};
    for (const { roomId } of allowed) contents[roomId] = [];
    for (const { roomId, ...row } of rows) contents[roomId]!.push(row);
    res.json({ contents });
}));

app.get("/room/:roomId", middleware, route(async (req, res) => {
    const roomId = Number(req.params.roomId);
    if (!Number.isInteger(roomId)) {
        res.status(400).json({ message: "Invalid room id" });
        return;
    }

    const room = await prismaClient.room.findUnique({
        where: { id: roomId },
        include: { _count: { select: { members: true } } }
    });
    if (!room || !(await isMember(roomId, req.userId!))) {
        // an existing room you are not in answers the same as a missing one,
        // so the endpoint cannot be used to enumerate other people's boards
        res.status(404).json({ message: "Room not found" });
        return;
    }

    res.json({
        room: {
            id: room.id,
            slug: room.slug,
            isAdmin: room.adminId === req.userId,
            memberCount: room._count.members,
            inviteCode: room.adminId === req.userId ? room.inviteCode : undefined
        }
    });
}));

app.patch("/room/:roomId", middleware, route(async (req, res) => {
    const roomId = Number(req.params.roomId);
    const parsedData = RenameRoomSchema.safeParse(req.body);
    if (!Number.isInteger(roomId) || !parsedData.success) {
        res.status(400).json({ message: "Board names are 3 to 120 characters" });
        return;
    }

    try {
        const { count } = await prismaClient.room.updateMany({
            where: { id: roomId, adminId: req.userId! },
            data: { slug: parsedData.data.name }
        });
        if (!count) {
            res.status(404).json({ message: "Room not found" });
            return;
        }
        res.json({ ok: true, name: parsedData.data.name });
    } catch (e) {
        if (!isNameTaken(e)) throw e;
        res.status(409).json({ message: "A board already exists with this name" });
    }
}));

app.delete("/room/:roomId", middleware, route(async (req, res) => {
    const roomId = Number(req.params.roomId);
    if (!Number.isInteger(roomId)) {
        res.status(400).json({ message: "Invalid room id" });
        return;
    }

    const room = await prismaClient.room.findUnique({ where: { id: roomId } });
    if (!room || !(await isMember(roomId, req.userId!))) {
        res.status(404).json({ message: "Room not found" });
        return;
    }

    if (room.adminId === req.userId) {
        await prismaClient.room.delete({ where: { id: roomId } });
    } else {
        // a guest leaves the room rather than deleting everyone else's board
        await prismaClient.roomMember.delete({
            where: { roomId_userId: { roomId, userId: req.userId! } }
        });
    }

    res.json({ ok: true });
}));

app.get("/chats/:roomId", middleware, route(async (req, res) => {
    const roomId = Number(req.params.roomId);
    if (!Number.isInteger(roomId)) {
        res.status(400).json({ message: "Invalid room id" });
        return;
    }

    if (!(await isMember(roomId, req.userId!))) {
        res.status(404).json({ message: "Room not found" });
        return;
    }

    const messages = await prismaClient.chat.findMany({
        where: { roomId },
        orderBy: { id: "desc" },
        take: 5000,
        select: { id: true, shapeId: true, message: true }
    });

    // newest first keeps the take to the most recent strokes, but they have
    // to be replayed oldest first so the board is drawn in the right order
    res.json({ messages: messages.reverse() });
}));

/* ── agents ────────────────────────────────────────────────────────────────
   the same operations twice over: plain HTTP for scripts, MCP for assistants */

app.get("/diagrams", agentLimiter, route(async (req, res) => {
    const { section, search } = req.query;
    res.json({ diagrams: await listDiagrams(req.userId!, { section: section ? String(section) : undefined, search: search ? String(search) : undefined }) });
}));
app.get("/diagrams/:id", agentLimiter, route(async (req, res) => {
    const { format } = req.query;
    if (format === "png" || format === "svg") {
        const scale = Math.min(4, Math.max(0.25, Number(req.query.scale) || 2));
        const picture = await pictureOf(req.userId!, Number(req.params.id), format, { theme: req.query.theme === "dark" ? "dark" : "light", scale });
        res.type(format === "png" ? "image/png" : "image/svg+xml").send(picture);
        return;
    }
    const diagram = await readDiagram(req.userId!, Number(req.params.id), format === "shapes" || format === "excalidraw" ? format : undefined);
    if (format === "text") res.type("text/plain").send(diagram.text);
    else res.json(diagram);
}));
app.post("/diagrams", agentLimiter, route(async (req, res) => {
    res.status(201).json(await createDiagram(req.userId!, valid(NewDiagramSchema, req.body)));
}));
app.put("/diagrams/:id", agentLimiter, route(async (req, res) => {
    res.json(await changeDiagram(req.userId!, Number(req.params.id), valid(ChangeDiagramSchema, req.body)));
}));
app.post("/diagrams/:id/edits", agentLimiter, route(async (req, res) => {
    res.json(await applyEdits(req.userId!, Number(req.params.id), valid(EditsSchema, req.body).edits));
}));
app.get("/guide", (req, res) => { res.type("text/plain").send(GUIDE); });

app.post("/mcp", personOrAgent, agentLimiter, route(handleMcp));
// there is no standing connection to listen on or to close
app.all("/mcp", (req, res) => { res.status(405).set("Allow", "POST").json({ message: "Send MCP messages with POST." }); });

function valid<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }, value: unknown): T {
    const parsed = schema.safeParse(value ?? {});
    if (parsed.success) return parsed.data;
    const [issue] = parsed.error.issues;
    throw new RequestError(400, issue ? `${issue.path.join(".") || "body"}: ${issue.message}` : "The request body is not valid.");
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof RequestError && !res.headersSent) {
        res.status(err.status).json({ message: err.message });
        return;
    }
    console.error(err);
    if (res.headersSent) return;
    res.status(500).json({ message: "Something went wrong" });
});
