// Presence beacons: the page posts one row per focused minute and per input
// burst, the server stamps it with its own clock and stores it as-is.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp, useResetDb } from "./test-utils.js";
import { db } from "../src/db/client.js";
import { userActivity } from "../src/db/schema.js";

let app: FastifyInstance;

beforeEach(async () => {
  app = await buildApp();
});
useResetDb();
afterEach(async () => {
  await app.close();
});

describe("POST /api/activity", () => {
  it("stores focus and input beacons with the chat and folder they came from", async () => {
    const before = Date.now();
    const focus = await app.inject({
      method: "POST",
      url: "/api/activity",
      payload: { kind: "focus", sessionId: "s-1", cwd: "C:/proj" },
    });
    expect(focus.statusCode).toBe(200);
    expect(focus.json()).toEqual({ ok: true });
    await app.inject({ method: "POST", url: "/api/activity", payload: { kind: "input" } });

    const rows = await db.select().from(userActivity);
    expect(rows).toHaveLength(2);
    const focusRow = rows.find((r) => r.kind === "focus")!;
    const inputRow = rows.find((r) => r.kind === "input")!;
    expect(focusRow).toMatchObject({ sessionId: "s-1", cwd: "C:/proj" });
    expect(focusRow.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(inputRow).toMatchObject({ sessionId: null, cwd: "" });
  });

  it("rejects an unknown beacon kind without writing a row", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/activity",
      payload: { kind: "typing" },
    });
    expect(res.statusCode).toBe(400);
    expect(await db.select().from(userActivity)).toHaveLength(0);
  });
});
