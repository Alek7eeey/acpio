# AGENTS.md

Notes for an agent working on this plugin.

## What this is

An acpio plugin: an ESM bundle (`dist/server.js`) whose default export is a
`PluginBundle` from `@acpio/plugin-api`:

```ts
(ctx: { config, home, log }) => ({ id, extensions: [...] })
```

The host calls it once at boot and keeps the extension points it returns:

- `mcpServer` — tools the model calls. acpio serves them as a real MCP endpoint,
  so the built-in agent, Cursor, OMP and opencode all see them alike.
- `modelProvider` — an OpenAI-compatible endpoint the user enables by pasting a key.
- `skillPath` — a folder of `<name>/SKILL.md` skills.

`node_modules/@acpio/plugin-api/dist/index.d.ts` is the contract.

## Rules the host holds you to

- The bundle is copied alone into acpio's cache: no `node_modules` there. Only
  `import type` may point at a package; a runtime import of anything but a
  `node:` built-in breaks the load (`acpio-plugin pack` warns about it).
- The registry is built once at boot. There is no hot reload and no per-request
  hook: a new version applies after the acpio server restarts.
- A plugin never sees a session. Tool permissions are asked by the harness; a
  result is clipped to 30k chars, a call times out at 180 s, a throw becomes an
  `isError` result instead of a broken chat.
- Plugins are trusted code — they run in the acpio server process with its full
  access, so only point acpio at bundles you are willing to run.

## Loop

```bash
npm install
npm run build      # tsc → dist/server.js
npm run pack       # writes version + bundle hash into acpio-plugins.json
```

In acpio: **Settings → Plugins → source** = the absolute path of this folder's
`acpio-plugins.json` → **Проверить** shows what the source holds → **restart the
server**. Then ask for the tool in a chat (`mcp__demo_greet`).

When the tool is missing: `GET /api/plugins` lists every plugin with its status
and error (a hash changed after `pack` and an incompatible `api` both fail there
with their own message).

## Changing what the plugin contributes

The whole contract is in `@acpio/plugin-api`: `McpServerContribution`,
`ModelProviderContribution`, `SkillFolderContribution` and the `PluginTool`
handler shape. Keep contributions declarative — the host reads them at boot and
owns what happens per call.
