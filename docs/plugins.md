# Plugins: Developer Guide

A plugin extends acpio itself. It is an ESM bundle whose default export is called
once, when the server boots, and returns the extension points the host keeps.
Its types are the whole contract: `packages/plugin-api/src/index.ts`.

```ts
import type { PluginBundle } from "@acpio/plugin-api";

export default (async (ctx) => ({ id: "my-plugin", extensions: [...] })) satisfies PluginBundle;
```

## What a plugin can add

| Point | What the user gets |
|---|---|
| `mcpServer` | Tools the model calls. acpio serves them as a real MCP endpoint, so the built-in agent, Cursor, OMP and opencode all see them alike — `mcp__<serverId>_<toolId>`. |
| `modelProvider` | An OpenAI-compatible endpoint: the user pastes only a key, the recommended models arrive in the picker. |
| `skillPath` | A folder of `<name>/SKILL.md` skills, scanned exactly like a folder the user added in Settings. |

Not in v1: web/UI extensions, slash commands, HTTP routes, hooks into a turn.

## Quick start

```bash
npx @acpio/plugin-cli init my-plugin   # template: bundle, manifest, AGENTS.md
cd my-plugin
npm install
npm run build                          # tsc → dist/server.js
npm run pack                           # writes version + bundle hash into acpio-plugins.json
```

Then point acpio at the folder's `acpio-plugins.json` — **Settings → Plugins → Config
source**, press **Check**, restart the server. The template's tool appears in a chat as
`mcp__demo_greet`.

Both packages ship from this repo: `packages/plugin-api` (`npm run pack:api` writes the
tarball into `tmp/`) and `packages/plugin-cli` (`node packages/plugin-cli/bin/acpio-plugin.mjs`).

## The manifest

```json
{
  "schema": 1,
  "plugins": [
    {
      "id": "my-plugin",
      "version": "0.1.0",
      "api": 1,
      "hash": "6c08c2e9",
      "enabled": true,
      "server": "./dist/server.js",
      "config": { "mcp": { "demo": { "greeting": "Привет" } } }
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `id` | `[a-z0-9-]`, up to 64 — names the cache folder and every `plugin:<id>:…` key. |
| `version` | From `package.json`; `pack` writes it. |
| `api` | Plugin API major the entry needs. The host speaks `1` (`PLUGIN_API` in `apps/server/src/services/plugins.ts`) and refuses another major with a plain error; absent = 1. |
| `hash` | First 8 hex of the bundle's sha256; the host refuses bytes that do not match. `pack` writes it; absent = take whatever is served. |
| `server` | Local path or URL of the bundle, resolved against the manifest's own location. |
| `enabled` | `false` — read and listed as off, not loaded. |
| `config` | The plugin's own object, handed to the bundle as `ctx.config`. `config.mcp.<serverId>` merges over the contribution's `config.defaults`. |

A single plugin needs no file: **Settings → Plugins → Plugins added here**
(`settings.pluginEntries`) takes its id, bundle path and config. One id — one plugin: a
row beats the file entry with the same id.

## Loading

Read once, at boot (`apps/server/src/services/plugins.ts`):

1. The manifest is read from the source; when the source is unreachable the last good copy
   (`data/plugins/manifest.json`) is used.
2. The bundle is copied (or downloaded) to `data/plugins/<id>/<version>-<hash>/server.js`.
   Same bytes → nothing is written.
3. `api` and `hash` are checked, then the bundle is `import()`-ed and its default export
   called with `{ config, home, log }`.
4. Anything that throws — the import, the call, a contribution's `create()` — is that
   plugin's state (`failed` with its error in `GET /api/plugins`), never a boot failure.

The registry never changes while the process lives: a new version, a new source or an
edited manifest applies after the server restarts (**Settings → Plugins** shows that a
restart is pending).

## Limits and trust

- **Plugins are trusted code.** They run in the acpio server process with its full access —
  files, network, environment. There is no sandbox. Only point acpio at bundles you would
  run yourself; anything untrusted belongs in an ordinary remote MCP server instead.
- **The bundle stands alone.** Only `server.js` is copied into the cache, so there is no
  `node_modules` next to it: `import type` may point at a package, a runtime import must be
  a `node:` built-in. `acpio-plugin pack` warns about bare imports.
- **A plugin never sees a session.** The harness asks the user for permission; the plugin
  gets the tool's arguments and nothing else.
- **Per call**: the result is clipped to 30 000 characters, a call times out after 180 s
  (the handler keeps running), and a throw becomes an `isError` result instead of a broken
  chat.
- **Names**: contribution ids are `[A-Za-z0-9_-]`; an MCP server's name must be unique
  across all plugins; a provider's id goes into the settings as
  `plugin:<pluginId>:<providerId>` so a plugin update never overwrites the user's edits.
- **Prompt**: everything a plugin contributes (a tool list, a provider, a skill) reaches a
  chat's prompt head once, at the chat's first turn — nothing a plugin does can change the
  head of a chat that is already running.

## Checking it

- **Settings → Plugins** — the loaded plugins with their state and what each one gave
  (servers and tool counts, providers, skills); **Check** reads the source again from where
  it points now, without loading anything.
- `GET /api/plugins` — the same as JSON, with each error.
- The MCP endpoint is `POST /api/mcp/plugin/<pluginId>/<serverId>?token=<boot token>`; the
  token lives in the server process only (`services/mcpToken.ts`) and is handed to the
  harness at `session/new`, so the end-to-end check is a chat, not `curl`.
- Worked examples: `packages/plugin-example` (an MCP server and a model provider) and
  `packages/plugin-ponytail` (a skill folder); the acceptance test is
  `apps/server/test/pluginExample.test.ts`.
