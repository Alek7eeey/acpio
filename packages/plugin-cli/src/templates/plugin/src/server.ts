/**
 * A plugin for acpio: an ESM bundle whose default export is called once, at
 * the server's boot, and returns the extension points the host keeps. The
 * types in `@acpio/plugin-api` are the whole contract.
 *
 * Keep everything `dist/server.js` needs inside that one file: the host copies
 * only the bundle into its cache folder, so `import type` is the only import
 * of a package that may survive the build.
 */
import type { PluginBundle, PluginTool } from "@acpio/plugin-api";

const bundle: PluginBundle = (ctx) => {
  ctx.log.info("started");
  return {
    id: "__PLUGIN_ID__",
    extensions: [
      {
        // Tools the model calls. acpio serves them over MCP to every harness,
        // and the tool shows up as `mcp__demo_greet`.
        mcpServer: {
          id: "demo",
          label: "__PLUGIN_ID__ tools",
          description: "One tool — replace it with your own.",
          // Merged as: these defaults ← the manifest's `config.mcp.demo` ← the user's edits.
          config: { defaults: { greeting: "Hello" }, sample: { greeting: "Привет" } },
          create: (server) => {
            const greeting = String(server.config.greeting ?? "Hello");
            const greet: PluginTool = {
              description: "Greet someone by name.",
              schema: {
                type: "object",
                properties: { name: { type: "string", description: "Who to greet" } },
                required: ["name"],
              },
              readOnly: true,
              handler: async (input) => {
                const { name } = (input ?? {}) as { name?: unknown };
                return `${greeting}, ${String(name ?? "world")}!`;
              },
            };
            return { tools: { greet } };
          },
        },
        // An OpenAI-compatible endpoint shipped with the plugin — the user pastes the key:
        // modelProvider: { id: "demo", label: "Demo provider", baseUrl: "https://example.invalid/v1",
        //   models: [{ id: "demo-small", label: "Demo Small", contextWindow: 131072 }] },
        // A folder of `<name>/SKILL.md` skills — the agent reads them with its own tools:
        // skillPath: "./skills",
      },
    ],
  };
};

export default bundle;
