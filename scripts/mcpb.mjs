// Packs the server as an MCP Bundle, which the Claude desktop app installs with a double click.
// Spec: https://github.com/modelcontextprotocol/mcpb/blob/main/MANIFEST.md
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const repo = "https://github.com/BrunoDonini/agent-in-dia";
const out = resolve(`agent-in-dia-${pkg.version}.mcpb`);

// The tools come from the server itself, so the manifest cannot drift from it.
const home = mkdtempSync(join(tmpdir(), "agent-in-dia-"));
const client = new Client({ name: "mcpb", version: pkg.version });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["plugin/dist/server.mjs"], env: { ...process.env, AGENT_IN_DIA_HOME: home }, stderr: "ignore" }));
const info = client.getServerVersion();
const { tools } = await client.listTools();
await client.close();

const manifest = {
  manifest_version: "0.3",
  name: "dia",
  display_name: info.title,
  version: pkg.version,
  description: info.description,
  long_description:
    "Claude opens, reads and uses tabs in [Dia](https://www.diabrowser.com). Every site needs your approval in Dia, and passwords, one-time codes and card fields stay yours.\n\n" +
    `It also needs the Agent in Dia extension in Dia: write "Connect Dia" in a chat and Claude guides you. More in the [README](${repo}#readme).`,
  author: { name: pkg.author, url: "https://github.com/BrunoDonini" },
  repository: { type: "git", url: `${repo}.git` },
  homepage: repo,
  documentation: `${repo}#readme`,
  support: `${repo}/issues`,
  icon: "icon.png",
  server: {
    type: "node",
    entry_point: "server/server.mjs",
    // The app starts the server in "/", which leaves no folder name to show in Dia.
    mcp_config: { command: "node", args: ["${__dirname}/server/server.mjs"], env: { AGENT_IN_DIA_LABEL: "Claude app", AGENT_IN_DIA_SESSION: "parent" } },
  },
  tools: tools.map(({ name, description }) => ({ name, description })),
  keywords: ["dia", "browser", "tabs", "automation"],
  license: pkg.license,
  // Only macOS has been tried.
  compatibility: { platforms: ["darwin"], runtimes: { node: pkg.engines.node } },
};

const dir = mkdtempSync(join(tmpdir(), "agent-in-dia-mcpb-"));
mkdirSync(join(dir, "server"));
writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
copyFileSync("plugin/dist/server.mjs", join(dir, "server/server.mjs"));
cpSync("plugin/extension", join(dir, "extension"), { recursive: true });
copyFileSync("extension/icons/128.png", join(dir, "icon.png"));
copyFileSync("LICENSE", join(dir, "LICENSE"));
copyFileSync("plugin/THIRD_PARTY_LICENSES.txt", join(dir, "THIRD_PARTY_LICENSES.txt"));
rmSync(out, { force: true });
execFileSync("zip", ["-q", "-X", "-r", out, "."], { cwd: dir });
rmSync(dir, { recursive: true });
rmSync(home, { recursive: true });
console.log(`${out}: ${tools.length} tools`);
