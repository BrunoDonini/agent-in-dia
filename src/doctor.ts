import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { VERSION } from "./protocol";

const run = promisify(execFile);

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Where Claude Code starts this server from. Its files are not a public format: what is not understood is left out. */
function registrations() {
  const dir = process.env.CLAUDE_CONFIG_DIR;
  const config = readJson(join(dir ?? homedir(), ".claude.json"));
  const claude = dir ?? join(homedir(), ".claude");
  const found: { where: string; file?: string }[] = [];
  const add = (where: string, servers: unknown) => {
    for (const [name, s] of Object.entries((servers ?? {}) as Record<string, { args?: unknown }>)) {
      const file = Array.isArray(s?.args) ? s.args.find((a) => typeof a === "string" && /plugin[\\/]dist[\\/]server\.mjs$/.test(a)) : undefined;
      if (file) found.push({ where: `"${name}" ${where}`, file });
    }
  };
  // A server registered for the folder hides the one with the same name registered for all projects.
  const here = config?.projects?.[process.cwd()]?.mcpServers ?? {};
  add("for all projects", Object.fromEntries(Object.entries(config?.mcpServers ?? {}).filter(([name]) => !(name in here))));
  add("for this folder", here);
  const enabled = readJson(join(claude, "settings.json"))?.enabledPlugins ?? {};
  for (const id of Object.keys(readJson(join(claude, "plugins/installed_plugins.json"))?.plugins ?? {}))
    if (id.startsWith("agent-in-dia@") && enabled[id] !== false) found.push({ where: `plugin ${id}` });
  return found;
}

/** Asking whether an app is running does not start it. An app that is not installed is an error. */
export async function browserState(bundle: string) {
  try {
    const { stdout } = await run("/usr/bin/osascript", ["-e", `application id "${bundle}" is running`]);
    return stdout.trim() === "true" ? "running" : "closed";
  } catch {
    return "not found";
  }
}

interface Context {
  port: number | null;
  tokenFile: string;
  /** Bundle ID, or empty where the check is not possible. */
  browser: string;
  settledState: () => Promise<string>;
  advice: () => string | null;
}

/** Checks the installation and explains in plain words what to fix. Returns the exit code. */
export async function runDoctor({ port, tokenFile, browser, settledState, advice }: Context): Promise<number> {
  let problems = 0;
  const ok = (s: string) => console.log(`ok       ${s}`);
  const note = (s: string) => console.log(`note     ${s}`);
  const problem = (s: string, fix: string) => {
    problems++;
    console.log(`PROBLEM  ${s}\n         ${fix}`);
  };
  console.log(`Agent in Dia ${VERSION}\n`);

  const node = process.versions.node;
  if (Number(node.split(".")[0]) >= 20) ok(`Node ${node}`);
  else problem(`Node ${node} is too old`, "Install Node 20 or later.");
  ok(`token in ${tokenFile}`);

  const found = registrations();
  for (const { where, file } of found)
    if (file && !existsSync(file)) problem(`${where} starts a file that is no longer there: ${file}`, "Remove it with: claude mcp remove <name>, then register the server again.");
  if (found.length > 1)
    problem(`Claude Code has this server ${found.length} times: ${found.map((f) => f.where).join(", ")}`, "Keep one. Each copy takes one of the five connections and shows up as another session.");
  else if (found.length) ok(`Claude Code: ${found[0]!.where}`);
  else note("not found in Claude Code. That is fine if you only use the Claude desktop app.");

  if (browser) {
    const state = await browserState(browser);
    if (state === "running") ok("Dia is open");
    else if (state === "closed") problem("Dia is closed", "Open it: the extension connects only while Dia is running.");
    else problem("Dia was not found", "Install it from https://www.diabrowser.com. For another browser, set AGENT_IN_DIA_APP.");
  }

  if (port !== null) console.log("         looking for the extension, up to 35 seconds...");
  const state = await settledState();
  const fix = advice();
  if (state === "connected" && !fix) ok("the extension is connected");
  else problem(state === "connected" ? "the versions differ" : `extension: ${state}`, fix ?? "");

  console.log(problems ? `\n${problems} ${problems === 1 ? "problem" : "problems"} found` : "\nEverything works");
  return problems ? 1 : 0;
}
