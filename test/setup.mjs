// Installation, pairing and diagnosis: CHROMIUM=/path/to/chromium npm run test:setup
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright-core";
import { WebSocket, WebSocketServer } from "ws";
import { EXT, PORTS, SERVER } from "./isolated.mjs";

const ID = "onogfjecbejkeccmflpmpdnhapbppfkp";
const POPUP = `chrome-extension://${ID}/popup.html`;
const VERSION = JSON.parse(readFileSync("package.json", "utf8")).version;
const temp = (name) => mkdtempSync(join(tmpdir(), `${name}-`));
const home = temp("agent-in-dia");
const claude = temp("claude");
const clipboard = join(home, "clipboard");
const env = { ...process.env, AGENT_IN_DIA_CLIPBOARD: clipboard, AGENT_IN_DIA_APP: "", AGENT_IN_DIA_HOME: home, CLAUDE_CONFIG_DIR: claude };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, f, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const v = await f();
    if (v) return v;
  }
  throw new Error(`timeout: ${what}`);
};
let passed = 0;
const ok = (s) => console.log(`ok ${++passed} ${s}`);

const startSession = async (extra = {}) => {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StdioClientTransport({ command: "node", args: [SERVER], env: { ...env, ...extra }, stderr: "ignore" }));
  return c;
};
const tool = async (c, name, args = {}) => (await c.callTool({ name, arguments: args })).content[0].text;
const status = async (c) => JSON.parse(await tool(c, "status"));
const inState = (c, state) => until(state, async () => (await status(c)).state === state);
const doctor = () =>
  new Promise((r) => execFile("node", [SERVER, "doctor"], { env }, (e, stdout) => r({ code: e?.code ?? 0, out: stdout })));
const token = await new Promise((r) => execFile("node", [SERVER, "--print-token"], { env }, (_, out) => r(out)));
const launch = (ext) =>
  chromium.launchPersistentContext(temp("profile"), {
    executablePath: process.env.CHROMIUM,
    headless: false,
    args: [...(process.env.HEADED ? [] : ["--headless=new"]), "--no-sandbox", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
const mac = (msg) => createHmac("sha256", token).update(msg).digest("hex");
const send = (ui, m) => ui.evaluate((m) => chrome.runtime.sendMessage(m), m);

// ---------------------------------------------------------------- diagnosis without a browser
const s1 = await startSession();
assert.equal((await status(s1)).state, "not seen");
ok("no extension: not seen");

/** An extension of another version, played by the test. */
const fakeExtension = (version) =>
  new Promise((r) => {
    const w = new WebSocket(`ws://127.0.0.1:${PORTS[0]}`, { origin: `chrome-extension://${ID}` });
    w.on("open", () => w.send(JSON.stringify({ t: "hello", nonce: "n" })));
    w.on("message", (d) => {
      const m = JSON.parse(d);
      if (m.t === "challenge") w.send(JSON.stringify({ t: "auth", mac: mac(`client:${PORTS[0]}:${m.nonce}:n`), browser: "fake", version }));
      if (m.t === "ready") r(w);
    });
  });
for (const [version, expected] of [[undefined, /extension is older/], ["99.0.0", /server is older/], [VERSION, null]]) {
  const w = await fakeExtension(version);
  const s = await status(s1);
  assert.equal(s.connected, true);
  assert.equal(s.extension, version ?? null);
  expected ? assert.match(s.advice, expected) : assert.equal(s.advice, null);
  // Two builds can have the same number: "0.1.0, not 0.1.0" explains nothing.
  if (!version) assert.ok(!s.advice.includes(VERSION));
  w.close();
  await inState(s1, "not seen");
}
ok("an older or newer extension connects, and the difference is reported");

const stray = new WebSocket(`ws://127.0.0.1:${PORTS[0]}`, { origin: "https://evil.example" });
await new Promise((r) => stray.on("error", r));
assert.equal((await status(s1)).state, "not seen");
ok("a refused origin does not change the diagnosis");

// ---------------------------------------------------------------- the folder of the extension
const folder = join(home, "extension");
const versionOf = (path) => JSON.parse(readFileSync(join(path, "manifest.json"), "utf8")).version;
const setVersion = (path, v) => writeFileSync(join(path, "manifest.json"), readFileSync(join(path, "manifest.json"), "utf8").replace(/"version": "[^"]+"/, `"version": "${v}"`));
assert.ok(!existsSync(folder));
const guide = await tool(s1, "connect");
assert.match(guide, /Load unpacked/);
assert.match(guide, /turn it on/);
assert.equal(readFileSync(clipboard, "utf8"), folder);
writeFileSync(clipboard, "");
assert.deepEqual(readdirSync(folder, { recursive: true }).sort(), readdirSync(EXT, { recursive: true }).sort());
ok("no extension: connect prepares its folder, which no session creates by itself");

const restart = async () => (await startSession()).close();
writeFileSync(join(folder, "popup.js"), "changed");
setVersion(folder, "99.0.0");
await restart();
assert.equal(versionOf(folder), "99.0.0");
assert.equal(readFileSync(join(folder, "popup.js"), "utf8"), "changed");
ok("a newer folder is left alone");
setVersion(folder, "0.0.1");
await Promise.all([restart(), restart(), restart()]);
assert.equal(versionOf(folder), VERSION);
assert.deepEqual(readFileSync(join(folder, "popup.js")), readFileSync(join(EXT, "popup.js")));
assert.ok(!existsSync(join(home, "extension.lock")));
ok("an older folder is updated by the next session, also when several start together");

const linked = temp("linked");
cpSync(EXT, join(linked, "mine"), { recursive: true });
setVersion(join(linked, "mine"), "0.0.1");
symlinkSync(join(linked, "mine"), join(linked, "extension"));
const s0 = await startSession({ AGENT_IN_DIA_HOME: linked });
await s0.close();
assert.equal(versionOf(join(linked, "mine")), "0.0.1");
ok("a linked folder is left to its owner");

const ctx = await launch(folder);
try {
  // ---------------------------------------------------------------- the real extension
  const ui = await ctx.newPage();
  await ui.goto(POPUP);
  await inState(s1, "unpaired");
  const t0 = Date.now();
  assert.match(await tool(s1, "tabs_list"), /no token yet/);
  assert.ok(Date.now() - t0 < 8000);
  ok("extension without a token: reported within seconds, not after the full wait");

  await send(ui, { type: "token", token: "wrong" });
  await inState(s1, "wrong token");
  assert.match(await tool(s1, "tabs_list"), /not the one of this server/);
  ok("wrong token reported");

  await s1.close();
  const plugins = join(claude, "plugins");
  mkdirSync(plugins);
  writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { "agent-in-dia@agent-in-dia": [{}] } }));
  let d = await doctor();
  assert.equal(d.code, 1);
  assert.match(d.out, /PROBLEM {2}extension: wrong token/);
  assert.match(d.out, /ok {7}Claude Code: plugin agent-in-dia/);
  writeFileSync(join(claude, ".claude.json"), JSON.stringify({ mcpServers: { dia: { command: "node", args: ["/gone/plugin/dist/server.mjs"] }, other: { url: "x" } } }));
  await send(ui, { type: "token", token });
  d = await doctor();
  assert.equal(d.code, 1);
  assert.match(d.out, /no longer there: \/gone/);
  assert.match(d.out, /has this server 2 times/);
  assert.match(d.out, /ok {7}the extension is connected/);
  const entry = { dia: { command: "node", args: [SERVER] } };
  writeFileSync(join(plugins, "installed_plugins.json"), "{}");
  writeFileSync(join(claude, ".claude.json"), JSON.stringify({ mcpServers: entry, projects: { [process.cwd()]: { mcpServers: entry } } }));
  d = await doctor();
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /ok {7}Claude Code: "dia" for this folder/);
  writeFileSync(join(claude, ".claude.json"), "{");
  d = await doctor();
  assert.equal(d.code, 0, d.out);
  assert.match(d.out, /Everything works/);
  assert.ok(!d.out.includes(token));
  ok("doctor: wrong token, missing file, double registration, same name in two scopes, unreadable settings, all well");

  // A server that knows the token but, like 0.1.0, not the versions.
  const old = new WebSocketServer({ host: "127.0.0.1", port: PORTS[4] });
  old.on("connection", (w) =>
    w.on("message", (raw) => {
      const m = JSON.parse(raw);
      if (m.t === "hello") w.send(JSON.stringify({ t: "challenge", nonce: "s", mac: mac(`server:${PORTS[4]}:${m.nonce}:s`), sid: "old", label: "old" }));
      if (m.t === "auth") w.send(JSON.stringify({ t: "ready" }));
    }),
  );
  const session = await until("old server", async () => (await send(ui, { type: "state" })).sessions[0]);
  assert.equal(session.outdated, "server");
  await ui.reload();
  await ui.waitForSelector(".note");
  assert.match(await ui.textContent(".note"), /old/);
  old.clients.forEach((w) => w.terminate());
  old.close();
  ok("an older server connects, and the popup says so");

  // ---------------------------------------------------------------- pairing
  const s2 = await startSession();
  const page = () => ctx.pages().filter((p) => p.url() === POPUP);
  const pasted = () => (existsSync(clipboard) ? readFileSync(clipboard, "utf8") : "");
  await inState(s2, "connected");
  assert.equal(await tool(s2, "connect"), "Dia is connected.");
  assert.equal(pasted(), "");
  ok("connect: nothing to do when already connected, and the clipboard is left alone");

  await ui.goto(`chrome-extension://${ID}/diag.html`);
  // The extension opened one by itself after the installation.
  for (const p of page()) await p.close();
  await send(ui, { type: "token", token: "" });
  await inState(s2, "unpaired");
  const first = tool(s2, "connect");
  const pair = await until("pairing page", () => page()[0]);
  await until("copied token", () => pasted() === token);
  await pair.waitForSelector("#token");
  assert.equal(await pair.evaluate(() => document.activeElement.id), "token");
  // Same as pasting: the value arrives in one step.
  await pair.fill("#token", pasted());
  const answer = await first;
  assert.equal(answer, "The user pasted the token and Dia is now connected.");
  assert.equal(pasted(), "");
  ok("connect: the page opens, pasting is enough, the clipboard is emptied");

  await send(ui, { type: "token", token: "f".repeat(64) });
  await inState(s2, "wrong token");
  await pair.reload();
  const second = tool(s2, "connect");
  await until("copied token", () => pasted() === token);
  await pair.fill("#token", token);
  await sleep(1500);
  assert.equal(await ui.evaluate(async () => (await chrome.storage.local.get("token")).token), "f".repeat(64));
  await pair.click("button.main");
  assert.match(await second, /now connected/);
  assert.equal(page().length, 1);
  ok("an existing token is replaced only after a click");

  await send(ui, { type: "token", token: "wrong" });
  await inState(s2, "wrong token");
  const third = tool(s2, "connect");
  third.catch(() => {});
  await until("copied token", () => pasted() === token);
  await s2.close();
  await until("clipboard emptied", () => pasted() === "");
  ok("the token leaves the clipboard when the session ends");

  const s3 = await startSession();
  await inState(s3, "wrong token");
  const fourth = tool(s3, "connect");
  await until("copied token", () => pasted() === token);
  writeFileSync(clipboard, "mine");
  await send(ui, { type: "token", token });
  await fourth;
  assert.equal(pasted(), "mine");
  await s3.close();
  ok("what the user copies in the meantime stays");

  // ---------------------------------------------------------------- sessions that do not use Dia
  const taken = async () => (await Promise.all(PORTS.map((p) => fetch(`http://127.0.0.1:${p}/`).then((r) => r.status === 426, () => false)))).filter(Boolean).length;
  const sessions = async () => (await send(ui, { type: "state" })).sessions;
  const idle = { AGENT_IN_DIA_IDLE: "3000" };
  const busy = await startSession({ AGENT_IN_DIA_LABEL: "busy" });
  const quiet = await Promise.all(["q1", "q2", "q3", "q4"].map((l) => startSession({ ...idle, AGENT_IN_DIA_LABEL: l })));
  assert.equal(await taken(), 5);
  const late = await startSession({ AGENT_IN_DIA_LABEL: "late" });
  let q = await status(late);
  assert.equal(q.state, "no free port");
  assert.match(q.advice, /try again later/);
  ok("all ports taken: reported, with what to do");
  await until("ports given back", async () => (await taken()) === 1);
  assert.equal((await status(busy)).connected, true);
  assert.equal((await status(late)).connected, true);
  ok("sessions that do not use Dia give their port back, and one that found none gets it");
  assert.match(await tool(quiet[0], "tabs_list"), /\[\]/);
  assert.ok((await sessions()).some((c) => c.label.startsWith("q1 ")));
  await until("port given back again", async () => (await taken()) === 2);
  ok("the next use takes a port again, and gives it back later");

  const web = createServer((_, r) => (r.setHeader("content-type", "text/html"), r.end("<title>Page</title>")));
  await new Promise((r) => web.listen(0, r));
  const site = `http://127.0.0.1:${web.address().port}`;
  const own = await ctx.newPage();
  await own.goto(site);
  const tabId = await ui.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}/*` }))[0].id, site.replace(/:\d+$/, ""));
  assert.equal((await status(quiet[1])).connected, true);
  const { sid } = (await sessions()).find((c) => c.label.startsWith("q2 "));
  await send(ui, { type: "share", tabId, sid, origin: site });
  await sleep(8000);
  assert.ok((await sessions()).some((c) => c.sid === sid));
  await send(ui, { type: "unshare", tabId });
  await until("port given back without the tab", async () => (await taken()) === 2);
  ok("a session with a tab keeps its port");

  await send(ui, { type: "decide", sid: "x", origin: site, decision: "always" });
  const app = await Promise.all([1, 2].map(() => startSession({ ...idle, AGENT_IN_DIA_LABEL: "app", AGENT_IN_DIA_SESSION: "parent" })));
  const opened = JSON.parse(await tool(app[0], "tab_open", { url: site }));
  await until("port of the unused server given back", async () => (await taken()) === 3);
  await sleep(8000);
  assert.equal(await taken(), 3);
  assert.match(await tool(app[0], "tabs_list"), new RegExp(`${opened.tabId}`));
  ok("the desktop app: only the server in use keeps its port");
  await send(ui, { type: "forget", origin: site });
  for (const c of [busy, late, ...quiet, ...app]) await c.close();
  web.close();

  // ---------------------------------------------------------------- update
  const manager = await ctx.newPage();
  await manager.goto("chrome://extensions");
  // An unpacked extension can be reloaded only in developer mode, which who loaded it has already turned on.
  await manager.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await send(ui, { type: "decide", sid: "x", origin: "https://always.example", decision: "always" });
  setVersion(folder, "99.0.0");
  for (const p of page()) await p.close();
  await ui.goto(POPUP);
  await ui.waitForSelector("button.main");
  assert.equal(await ui.locator("button").count(), 1);
  assert.equal(await ui.evaluate(() => chrome.runtime.getManifest().version), VERSION);
  await until("badge", () => ui.evaluate(async () => (await chrome.action.getBadgeText({})) === "↑"), 40000);
  ok("new files on disk: the popup and the badge say so, and the old code keeps running");
  await ui.click("button.main").catch(() => {});
  const fresh = await until("reloaded extension", async () => {
    const p = await ctx.newPage();
    return p.goto(POPUP).then(() => p, () => p.close());
  });
  assert.equal(await fresh.evaluate(() => chrome.runtime.getManifest().version), "99.0.0");
  const kept = await fresh.evaluate(() => chrome.storage.local.get());
  assert.equal(kept.token, token);
  assert.deepEqual(kept.always, ["https://always.example"]);
  const s4 = await startSession();
  await inState(s4, "connected");
  assert.match((await status(s4)).advice, /server is older/);
  await s4.close();
  ok("reloaded on a click: new version running, token and permanent approvals kept");

  console.log(`\n${passed} checks passed`);
} finally {
  await ctx.close().catch(() => {});
  await s1.close();
}
process.exit(0);
