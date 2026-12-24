import { Request, Response, NextFunction } from "express";
import { prismaClient } from "@repo/db/client";
import { passwordStamp, readToken } from "./tokens";

// `req.userId` is set by the auth middleware below. Declaring it on Express'
// own Request keeps every handler typed instead of reaching for @ts-ignore.
declare global {
    // eslint-disable-next-line @typescript-eslint/no-namespace
    namespace Express {
        interface Request {
            userId?: string;
            /** When the session was signed in, so an old one can be renewed. */
            issuedAt?: number;
        }
    }
}

/** Lets a signed-in person through. Agent keys are turned away. */
export function middleware(req: Request, res: Response, next: NextFunction) {
    // reading the token throws on anything missing, malformed or expired, which
    // without this would surface as a 500 instead of a 403
    try {
        const token = readToken(req.headers["authorization"]);
        if (!("session" in token)) throw new Error("agent keys only open diagrams");
        req.userId = token.session.userId;
        req.issuedAt = token.session.issuedAt;
    } catch {
        res.status(403).json({ message: "Unauthorized" });
        return;
    }
    next();
}

/** Lets a person or their agent through, for the routes that only draw. */
export async function personOrAgent(req: Request, res: Response, next: NextFunction) {
    try {
        const token = readToken(req.headers["authorization"]);
        if ("session" in token) {
            req.userId = token.session.userId;
        } else {
            const user = await prismaClient.user.findUnique({ where: { id: token.agent.userId }, select: { password: true } });
            if (!user || passwordStamp(user.password) !== token.agent.stamp) throw new Error("revoked");
            req.userId = token.agent.userId;
        }
    } catch {
        res.setHeader("WWW-Authenticate", "Bearer");
        res.status(401).json({ message: "Send a valid agent key as 'Authorization: Bearer <key>'. Make one under Agent access on the diagrams page." });
        return;
    }
    next();
}

/**
 * A small fixed-window limiter for the unauthenticated endpoints. Sign in and
 * sign up are the only paths an attacker can hit without a token, so leaving
 * them uncapped invites credential stuffing.
 */
export function rateLimit({ windowMs, max, key = (req) => req.ip ?? "unknown" }: { windowMs: number; max: number; key?: (req: Request) => string }) {
    const hits = new Map<string, { count: number; resetAt: number }>();

    return (req: Request, res: Response, next: NextFunction) => {
        const now = Date.now();
        const id = key(req);
        const entry = hits.get(id);

        if (!entry || entry.resetAt <= now) {
            hits.set(id, { count: 1, resetAt: now + windowMs });
        } else if (entry.count >= max) {
            res.status(429).json({
                message: "Too many attempts. Try again in a minute."
            });
            return;
        } else {
            entry.count += 1;
        }

        // drop expired keys so a long-running process doesn't grow unbounded
        if (hits.size > 5000) {
            for (const [k, v] of hits) {
                if (v.resetAt <= now) hits.delete(k);
            }
        }

        next();
    };
}
