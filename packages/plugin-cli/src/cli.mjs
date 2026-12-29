/**
 * `acpio-plugin` — the author's side of the acpio plugin contract. `init` lays
 * a plugin folder down from the template, `pack` pins the built bundle in its
 * manifest. No dependencies: this is the first thing a plugin author runs.
 *
 * The manifest's `api` and `hash` are what the host checks before it imports
 * anything — the contract major it speaks (`PLUGIN_API` in the server's
 * services/plugins.ts) and the exact bytes it is going to run.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Contract major this CLI writes into a manifest — the host's PLUGIN_API. */
export const PLUGIN_API = 1;

const TEMPLATE_DIR = fileURLToPath(new URL("./templates/plugin", import.meta.url));
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const BUNDLE = "dist/server.js";
const MANIFEST = "acpio-plugins.json";
const PLACEHOLDER_ID = "__PLUGIN_ID__";
const PLACEHOLDER_NAME = "__PACKAGE_NAME__";

export const USAGE = `acpio-plugin — a plugin for acpio, from template to manifest

  acpio-plugin init <name>    lay down a plugin folder from the template
  acpio-plugin pack [dir]     pin the built bundle (${BUNDLE}) in ${MANIFEST}

Then point acpio at <dir>/${MANIFEST}: Settings → Plugins → source, press
"Проверить" and restart the server. A tool shows up in a chat as
mcp__<serverId>_<toolId>.
`;

/** A plugin id names a folder and every `plugin:<id>:…` key — lowercase kebab. */
export function pluginIdOf(name) {
  const id = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!ID_RE.test(id)) throw new Error(`"${name}" does not make a plugin id ([a-z0-9-], up to 64)`);
  return id;
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function writeFile(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

async function readJson(file, fallbackWhenMissing = undefined) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (err) {
    if (fallbackWhenMissing !== undefined && err?.code === "ENOENT") return fallbackWhenMissing;
    throw new Error(`${path.basename(file)}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Every template file, with the plugin's id and package name filled in. */
async function templateFiles(id) {
  const out = [];
  const walk = async (dir, rel) => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const from = path.join(dir, entry.name);
      const to = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(from, to);
      else out.push([to, from]);
    }
  };
  await walk(TEMPLATE_DIR, "");
  return Promise.all(
    out.map(async ([rel, from]) => [
      rel,
      (await fs.readFile(from, "utf8"))
        .replaceAll(PLACEHOLDER_ID, id)
        .replaceAll(PLACEHOLDER_NAME, `acpio-plugin-${id}`),
    ]),
  );
}

/** Write the template into `<cwd>/<name>`; an existing non-empty folder is refused. */
export async function init(name, cwd = process.cwd()) {
  const id = pluginIdOf(name);
  const folder = path.resolve(cwd, name);
  if ((await exists(folder)) && (await fs.readdir(folder)).length) {
    throw new Error(`${folder} is not empty`);
  }
  for (const [rel, text] of await templateFiles(id)) {
    await writeFile(path.join(folder, rel), text);
  }
  // Written here rather than shipped as a template file: npm leaves .gitignore
  // files out of a package.
  await writeFile(path.join(folder, ".gitignore"), "node_modules/\ndist/\n");
  return { id, folder };
}

/** First 8 hex of sha256 — the same hash the host names its cache folder by. */
export function bundleHash(bytes) {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 8);
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g;

/**
 * Modules the bundle imports at runtime that will not be there: the host copies
 * only `server.js` into its cache, so a bare package name has no node_modules
 * to resolve against. Node built-ins and relative paths are fine.
 */
export function bareImports(code) {
  const out = new Set();
  for (const match of code.matchAll(IMPORT_RE)) {
    const spec = match[1];
    if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) continue;
    out.add(spec);
  }
  return [...out];
}

/**
 * Stamp `version`, `api` and the bundle's `hash` into the manifest entry —
 * what the host reads before it runs anything. The author's own fields
 * (`config`, `enabled`) are kept as they are.
 */
export async function pack(dir = process.cwd()) {
  const folder = path.resolve(dir);
  const pkg = await readJson(path.join(folder, "package.json"));
  const manifestPath = path.join(folder, MANIFEST);
  const manifest = await readJson(manifestPath, { schema: 1, plugins: [] });
  const rows = Array.isArray(manifest.plugins) ? manifest.plugins : [];
  const known = rows[0] ?? {};
  const id =
    typeof known.id === "string" && ID_RE.test(known.id)
      ? known.id
      : pluginIdOf(String(pkg.name ?? "").replace(/^acpio-plugin-/, ""));
  const bundlePath = path.join(folder, BUNDLE);
  if (!(await exists(bundlePath))) {
    throw new Error(`${BUNDLE} is missing — build the plugin first (npm run build)`);
  }
  const bytes = await fs.readFile(bundlePath);
  const version = String(pkg.version ?? "").trim();
  if (!version) throw new Error("package.json has no version");
  const hash = bundleHash(bytes);
  const entry = { ...known, id, version, api: PLUGIN_API, hash, server: `./${BUNDLE}` };
  manifest.schema = manifest.schema ?? 1;
  manifest.plugins = [entry, ...rows.slice(1)];
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { id, version, hash, manifestPath, bare: bareImports(bytes.toString("utf8")) };
}

export async function main(argv, io = { log: console.log, warn: console.warn, error: console.error }) {
  const [command, arg] = argv;
  try {
    if (command === "init") {
      if (!arg) throw new Error("init needs a name: acpio-plugin init my-plugin");
      const { id, folder } = await init(arg);
      io.log(`created ${folder} (plugin id "${id}")`);
      io.log("");
      io.log("next:");
      io.log(`  cd ${arg} && npm install && npm run build`);
      io.log("  npm run pack");
      io.log(`  Settings → Plugins → ${path.join(folder, MANIFEST)} → Проверить → restart acpio`);
      return 0;
    }
    if (command === "pack") {
      const out = await pack(arg ?? process.cwd());
      io.log(`${out.id}@${out.version} · hash ${out.hash}`);
      io.log(out.manifestPath);
      for (const spec of out.bare) {
        io.warn(`warning: the bundle imports "${spec}" at runtime — the host cache has no node_modules`);
      }
      return 0;
    }
    if (command === "help" || command === "--help" || command === "-h") {
      io.log(USAGE);
      return 0;
    }
    io.error(USAGE);
    return 2;
  } catch (err) {
    io.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}
