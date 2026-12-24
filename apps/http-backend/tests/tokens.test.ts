import assert from "node:assert/strict";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "@repo/backend-common/config";
import { passwordStamp, readToken, signAgentKey, signSession } from "../src/tokens";

test("sessions and agent keys are told apart and cannot stand in for each other", () => {
    const session = readToken(`Bearer ${signSession("u1")}`);
    assert.ok("session" in session && session.session.userId === "u1");
    const key = signAgentKey("u1", "hash-one");
    const agent = readToken(`Bearer ${key}`);
    assert.ok("agent" in agent && agent.agent.stamp === passwordStamp("hash-one"));
    assert.notEqual(passwordStamp("hash-one"), passwordStamp("hash-two"), "a new password retires old keys");
    assert.throws(() => readToken(key.replace("exd_", "")), /wrong kind/, "a key without its prefix is not a session");
    assert.throws(() => readToken(`exd_${signSession("u1")}`), /wrong kind/);
    assert.throws(() => readToken(jwt.sign({ userId: "u1" }, "another secret")));
    assert.throws(() => readToken(jwt.sign({ userId: "u1" }, JWT_SECRET, { expiresIn: -1 })));
    assert.throws(() => readToken(undefined));
});
