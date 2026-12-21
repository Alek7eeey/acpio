// A new board takes the first slot of the sidebar tree, where folders and
// boards share one sequence — the reader who just created it finds it on top.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { FastifyInstance } from "fastify";
import type { BoardDto } from "@acpio/shared";
import { buildApp, useResetDb } from "./test-utils.js";
import { db } from "../src/db/client.js";
import { boards, chatFolders } from "../src/db/schema.js";

let app: FastifyInstance;

beforeEach(async () => {
  app = await buildApp();
  await db.delete(boards);
  await db.delete(chatFolders);
});

afterEach(async () => {
  await app.close();
});

useResetDb();

async function createBoard(name: string): Promise<BoardDto> {
  const res = await app.inject({ method: "POST", url: "/api/boards", payload: { name } });
  expect(res.statusCode).toBe(200);
  return res.json() as BoardDto;
}

async function listBoards(): Promise<BoardDto[]> {
  const res = await app.inject({ method: "GET", url: "/api/boards" });
  expect(res.statusCode).toBe(200);
  return res.json() as BoardDto[];
}

describe("creating a board", () => {
  it("puts it at the top of the tree, above the folders and boards already there", async () => {
    await db.insert(chatFolders).values({ cwd: "E:/proj", sortOrder: 0 });
    await createBoard("Old");

    const fresh = await createBoard("Fresh");
    const list = await listBoards();

    expect(list[0]!.id).toBe(fresh.id);
    expect(list.slice(1).every((b) => b.sortOrder > fresh.sortOrder)).toBe(true);
  });
});
