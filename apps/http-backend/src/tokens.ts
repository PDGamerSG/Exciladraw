import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "@repo/backend-common/config";

const KEY_PREFIX = "exd_";

export type Session = { userId: string; issuedAt: number };
export type AgentKey = { userId: string; stamp: string };

export function signSession(userId: string) {
    // an unexpiring token stays valid forever once it leaks out of localStorage
    return jwt.sign({ userId }, JWT_SECRET, { expiresIn: "7d" });
}

/**
 * Marks which password a key was made under. Changing the password changes the
 * stamp, and with it every key stops working, which is how keys are revoked.
 */
export const passwordStamp = (hash: string) => createHash("sha256").update(hash).digest("hex").slice(0, 16);

/** A long-lived key that can draw but cannot touch the account. */
export function signAgentKey(userId: string, passwordHash: string) {
    return KEY_PREFIX + jwt.sign({ userId, agent: passwordStamp(passwordHash) }, JWT_SECRET, { expiresIn: "365d" });
}

/** Throws when a token is missing, malformed, expired or not one of ours. */
export function readToken(header: string | undefined): { session: Session } | { agent: AgentKey } {
    const token = (header ?? "").replace(/^Bearer\s+/i, "").trim();
    const isKey = token.startsWith(KEY_PREFIX);
    const decoded = jwt.verify(isKey ? token.slice(KEY_PREFIX.length) : token, JWT_SECRET);
    if (typeof decoded === "string" || !decoded.userId) throw new Error("not a session");
    const userId = String(decoded.userId);
    // the two are never interchangeable, whichever way round they are sent
    if (isKey !== (typeof decoded.agent === "string")) throw new Error("wrong kind of token");
    return isKey ? { agent: { userId, stamp: decoded.agent as string } } : { session: { userId, issuedAt: (decoded.iat ?? 0) * 1000 } };
}
