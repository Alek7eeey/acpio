// The author's side of the plugin contract: `acpio-plugin init` lays a plugin
// folder down from the template, the template compiles with `tsc`, `pack` pins
// the bundle in the manifest — and the real loader then accepts that manifest.
// A break anywhere in that chain is a third-party developer's first five minutes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let root: string;
let repo: string;

const cli = () => path.join(repo, "packages", "plugin-cli", "bin", "acpio-plugin.mjs");
const run = (args: string[], cwd = root) =>
  spawnSync(process.execPath, [cli(), ...args], { cwd, encoding: "utf8" });

/** The contract as an author gets it from npm: a `.d.ts`, nothing to compile. */
async function linkContract(dir: string): Promise<void> {
  const at = path.join(dir, "node_modules", "@acpio", "plugin-api");
  await fs.mkdir(at, { recursive: true });
  await fs.writeFile(
    path.join(at, "package.json"),
    JSON.stringify({ name: "@acpio/plugin-api", version: "0.1.0", types: "./index.d.ts" }),
  );
  await fs.copyFile(
    path.join(repo, "packages", "plugin-api", "src", "index.ts"),
    path.join(at, "index.d.ts"),
  );
}

beforeAll(async () => {
  repo = (await import("../src/db/client.js")).REPO_ROOT;
  root = await fs.mkdtemp(path.join(os.tmpdir(), "acpio-plugin-cli-"));
});

afterAll(async () => {
  delete process.env.ACPIO_PLUGINS_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe("acpio-plugin init", () => {
  it("lays down the template with the plugin's id in it, and refuses a taken folder", async () => {
    const res = run(["init", "my-plugin"]);
    expect(res.status, res.stderr).toBe(0);
    const dir = path.join(root, "my-plugin");
    const files = (await fs.readdir(dir, { recursive: true }))
      .map((f) => String(f).replace(/\\/g, "/"))
      .filter((f) => f !== "src");
    expect(files.sort()).toEqual([
      ".gitignore",
      "AGENTS.md",
      "acpio-plugins.json",
      "package.json",
      "src/server.ts",
      "tsconfig.json",
    ]);

    const server = await fs.readFile(path.join(dir, "src", "server.ts"), "utf8");
    const manifestText = await fs.readFile(path.join(dir, "acpio-plugins.json"), "utf8");
    expect(server).toContain('id: "my-plugin"');
    expect(server + manifestText).not.toContain("__PLUGIN_");
    expect(JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")).name).toBe(
      "acpio-plugin-my-plugin",
    );
    expect(JSON.parse(manifestText).plugins[0]).toMatchObject({ id: "my-plugin", api: 1 });

    const again = run(["init", "my-plugin"]);
    expect(again.status).toBe(1);
    expect(again.stderr).toContain("not empty");
  });
});

describe("acpio-plugin pack", () => {
  it("the template compiles, pack pins it, and the host loads what it pinned", async () => {
    const dir = path.join(root, "my-plugin");
    await linkContract(dir);

    // Before the build there is nothing to pin, and pack says so.
    const early = run(["pack", dir]);
    expect(early.status).toBe(1);
    expect(early.stderr).toContain("dist/server.js is missing");

    const tsc = spawnSync(
      process.execPath,
      [path.join(repo, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(tsc.status, tsc.stdout + tsc.stderr).toBe(0);

    const packed = run(["pack", dir]);
    expect(packed.status, packed.stderr).toBe(0);
    const manifestPath = path.join(dir, "acpio-plugins.json");
    const entry = JSON.parse(await fs.readFile(manifestPath, "utf8")).plugins[0];
    const bytes = await fs.readFile(path.join(dir, "dist", "server.js"));
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
    expect(entry).toEqual({
      id: "my-plugin",
      version: "0.1.0",
      api: 1,
      hash,
      server: "./dist/server.js",
      config: {},
    });
    expect(packed.stdout).toContain(hash);

    // The real loader takes that manifest as it stands.
    process.env.ACPIO_PLUGINS_DIR = path.join(root, "plugins-cache");
    const { ensureSchema } = await import("../src/db/ensureSchema.js");
    const plugins = await import("../src/services/plugins.js");
    const settings = await import("../src/services/settings.js");
    await ensureSchema();
    await settings.updateSettings({ pluginsConfig: manifestPath, pluginEntries: [] });
    await plugins.loadPlugins();

    const state = await plugins.pluginsState();
    expect(state.plugins.filter((p) => !p.shipped).map((p) => [p.id, p.status, p.error])).toEqual([
      ["my-plugin", "loaded", undefined],
    ]);
    const server = plugins.findPluginMcpServer("my-plugin", "demo");
    expect(server?.tools.map((t) => t.name)).toEqual(["greet"]);
    const answer = await plugins.handlePluginMcpRequest(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "greet", arguments: { name: "мир" } } },
      server!,
    );
    expect(
      (answer.body as { result: { content: Array<{ text: string }> } }).result.content[0].text,
    ).toBe("Hello, мир!");
  });

  it("warns about a runtime import the host cache has no node_modules for", async () => {
    const dir = path.join(root, "bare-import");
    run(["init", "bare-import"], root);
    await fs.mkdir(path.join(dir, "dist"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "dist", "server.js"),
      `import leftPad from "left-pad";\nexport default () => ({ id: "bare-import", extensions: [] });\n`,
    );
    const res = run(["pack", dir]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).toContain('imports "left-pad"');
  });
});
