// Needs a Chromium that accepts --load-extension: CHROMIUM=/path/to/chromium npm test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright-core";
import { WebSocket, WebSocketServer } from "ws";
import { EXT, PORTS, SERVER } from "./isolated.mjs";

const OVERLAY = resolve("test/fixtures/overlay");
const ID = "onogfjecbejkeccmflpmpdnhapbppfkp";
// Without AGENT_IN_DIA_APP, tab_show and the approval requests would bring the user's own Dia to the front.
const env = { ...process.env, AGENT_IN_DIA_APP: "", AGENT_IN_DIA_HOME: mkdtempSync(join(tmpdir(), "agent-in-dia-")) };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pages = {
  "/": `<!doctype html><title>Test</title><h1>Form</h1>
<form onsubmit="event.preventDefault();out.textContent='sent:'+n.value+':'+event.isTrusted">
<label>Name <input id=n value=old></label>
<label>Password <input type=password value=topsecret></label>
<label>Revealed <input autocomplete=current-password value=shownsecret></label>
<label>Card <input autocomplete=cc-number></label>
<select id=m autocomplete=cc-exp-month aria-label=Expiry><option>01</option><option>02</option></select>
<select id=s aria-label=Color onchange="out.textContent='color:'+s.value"><option value=r>Red</option><option value=b>Blue</option></select>
<button>Submit</button></form>
<div id=out></div><button onclick="out.textContent='conf:'+confirm('Delete everything?')">Delete</button>
<div style="position:relative"><button>Covered</button><div style="position:absolute;inset:0">veil</div></div>
<a href="/second" target=_blank>New tab</a> <a id=x>Other site</a><div id=h></div>
<div contenteditable id=ce aria-label=Note>abc</div>
<script>x.href='http://localhost:'+location.port+'/other';
h.attachShadow({mode:'open'}).innerHTML='<button onclick="this.textContent=\\'shadow ok\\'">Shadow</button>';
console.log('page start');setTimeout(()=>{throw new Error('boom')})</script>`,
  "/second": "<!doctype html><title>Second</title><p>second",
  "/other": "<!doctype html><title>Private title</title><script>console.log('other site log')</script>",
  "/login": `<!doctype html><title>Login</title><form onsubmit="event.preventDefault();out.textContent='login:'+u.value">
<label>User <input id=u></label><label>Nickname <input id=n data-overlay=input value=x></label>
<label>Short <input id=m data-overlay=input maxlength=2></label><button>Sign in</button></form><div id=out></div>`,
};
const web = createServer((q, r) => (r.setHeader("content-type", "text/html"), r.end(pages[q.url] ?? pages["/"])));
await new Promise((r) => web.listen(0, r));
const { port } = web.address();
const A = `http://127.0.0.1:${port}/`;
const B = `http://localhost:${port}/`;

const startSession = async (project, extra = {}) => {
  const c = new Client({ name: "test", version: "1" });
  await c.connect(new StdioClientTransport({ command: "node", args: [SERVER], env: { ...env, CLAUDE_PROJECT_DIR: `/tmp/${project}`, ...extra }, stderr: "ignore" }));
  return c;
};
const c1 = await startSession("first");
const tool = async (name, args = {}, client = c1) => {
  const r = await client.callTool({ name, arguments: args });
  const [first] = r.content;
  if (r.isError) throw new Error(first.text);
  return first.type === "image" ? first.data : first.text;
};
const json = async (...a) => JSON.parse(await tool(...a));
let passed = 0;
const ok = (s) => console.log(`ok ${++passed} ${s}`);

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "profile-")), {
  executablePath: process.env.CHROMIUM,
  headless: false,
  args: [...(process.env.HEADED ? [] : ["--headless=new"]), "--no-sandbox", `--disable-extensions-except=${EXT},${OVERLAY}`, `--load-extension=${EXT},${OVERLAY}`],
});
try {
  const setup = `chrome-extension://${ID}/popup.html`;
  for (let i = 0; i < 50 && !ctx.pages().some((p) => p.url() === setup); i++) await sleep(200);
  const opened = ctx.pages().filter((p) => p.url() === setup);
  assert.equal(opened.length, 1);
  await opened[0].waitForSelector("#token");
  await opened[0].close();
  ok("the token page opens after the installation");

  // Same view as chrome://extensions, where the browser lists the extension's errors.
  const manager = await ctx.newPage();
  await manager.goto("chrome://extensions");
  await manager.evaluate(async (extensionId) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId, errorCollection: true });
  }, ID);

  assert.equal((await c1.listTools()).tools.length, 16);
  ok("16 tools exposed");
  assert.equal(statSync(join(env.AGENT_IN_DIA_HOME, "token")).mode & 0o777, 0o600);
  ok("token readable by its owner only");

  // Attacks on the socket
  const outcome = await new Promise((r) => {
    const w = new WebSocket(`ws://127.0.0.1:${PORTS[0]}`, { origin: "https://evil.example" });
    w.on("error", () => r("refused"));
    w.on("open", () => r("open"));
  });
  assert.equal(outcome, "refused");
  ok("web origin refused");
  const code = await new Promise((r) => {
    const w = new WebSocket(`ws://127.0.0.1:${PORTS[0]}`, { origin: `chrome-extension://${ID}` });
    w.on("open", () => w.send(JSON.stringify({ t: "hello", nonce: "x" })));
    w.on("message", () => w.send(JSON.stringify({ t: "auth", mac: "0".repeat(64), browser: "x" })));
    w.on("close", r);
  });
  assert.equal(code, 4003);
  ok("local process without the token refused");
  let leaked = false;
  let contacted = false;
  const fake = new WebSocketServer({ host: "127.0.0.1", port: PORTS[4] });
  fake.on("connection", (w) =>
    w.on("message", (d) => {
      if (JSON.parse(d).t !== "hello") return void (leaked = true);
      contacted = true;
      w.send(JSON.stringify({ t: "challenge", nonce: "a", mac: "0".repeat(64), sid: "z", label: "z" }));
      w.send(JSON.stringify({ t: "ready" }));
      w.send(JSON.stringify({ t: "req", id: 1, tool: "tabs_list", args: {} }));
    }),
  );
  // Knows no token either, but gets a valid proof by passing the extension's nonce on to the real server.
  let relayed = false;
  const conceded = [];
  const relay = new WebSocketServer({ host: "127.0.0.1", port: PORTS[3] });
  relay.on("connection", (w) => {
    const real = new WebSocket(`ws://127.0.0.1:${PORTS[0]}`, { origin: `chrome-extension://${ID}` });
    real.on("error", () => {});
    real.on("message", (d) => {
      if (JSON.parse(d).t !== "challenge") return;
      relayed = true;
      w.send(String(d));
      w.send(JSON.stringify({ t: "ready" }));
      w.send(JSON.stringify({ t: "req", id: 1, tool: "tabs_list", args: {} }));
    });
    w.on("message", (d) => {
      const { t } = JSON.parse(d);
      if (t !== "hello") return void conceded.push(t);
      if (real.readyState === WebSocket.OPEN) real.send(String(d));
      else real.on("open", () => real.send(String(d)));
    });
    w.on("close", () => real.terminate());
  });

  const ui = await ctx.newPage();
  await ui.goto(`chrome-extension://${ID}/popup.html`);
  const msg = (...a) => ui.evaluate((q) => chrome.i18n.getMessage(...q), a);
  await ui.fill("#token", execFileSync("node", [SERVER, "--print-token"], { env }).toString());
  await sleep(1500);
  assert.equal((await json("status")).connected, true);
  ok("connected with the token");
  assert.ok(contacted && !leaked);
  assert.equal((await ui.evaluate(() => chrome.runtime.sendMessage({ type: "state" }))).authError, false);
  ok("fake server contacted but ignored");
  assert.ok(relayed);
  assert.deepEqual(conceded, []);
  ok("proof relayed from the real server refused on another port");
  for (const s of [fake, relay]) {
    s.clients.forEach((w) => w.terminate());
    s.close();
  }

  // Approval
  const answer = async (button, p) => {
    p.catch(() => {});
    const pg = await ctx.waitForEvent("page", { predicate: (q) => q.url().includes("approve.html"), timeout: 8000 });
    await pg.waitForLoadState();
    await pg.click(button);
    return p;
  };
  await assert.rejects(answer("#deny", tool("tab_open", { url: B })), /denied/);
  ok("site denied");
  await assert.rejects(tool("tab_open", { url: B }), /denied/);
  ok("no new request after a refusal");
  await assert.rejects(tool("tab_open", { url: "file:///etc/passwd" }), /http and https/);
  await assert.rejects(tool("tab_open", { url: "chrome://settings" }), /http and https/);
  ok("file:// and chrome:// refused");
  const t = await answer("#session", json("tab_open", { url: A }));
  assert.equal(t.title, "Test");
  ok("tab opened after approval");
  const id = t.tabId;
  await assert.rejects(answer("#deny", tool("tab_open", { url: A.replace("http:", "https:") })), /denied access to https:/);
  assert.match(await tool("page_read", { tabId: id }), /Test/);
  ok("http and https approved separately");
  const stolen = await ui.evaluate(async (tabId) => {
    const func = () => chrome.storage.local.get("token").then((v) => v.token ?? "missing", () => "refused");
    return (await chrome.scripting.executeScript({ target: { tabId }, func }))[0].result;
  }, id);
  assert.equal(stolen, "refused");
  assert.equal(await ui.evaluate(async () => (await chrome.storage.local.get("token")).token.length), 64);
  ok("token readable by the extension, not by scripts in pages");

  // From here on the user works in another tab: Claude's tab stays in the background.
  const user = await ctx.newPage();
  await user.setContent("<title>User</title><input id=u autofocus>");
  await user.bringToFront();
  await user.focus("#u");
  await user.keyboard.type("my text");
  const front = () => ui.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].title);
  assert.equal(await front(), "User");
  const raw = await ctx.newCDPSession(ctx.pages().find((q) => q.url() === A));
  await raw.send("Page.setWebLifecycleState", { state: "frozen" });

  const read = () => tool("page_read", { tabId: id });
  const text = () => tool("page_read", { tabId: id, mode: "text" });
  const refOf = (s, re) => {
    const line = s.split("\n").find((q) => re.test(q));
    assert.ok(line, `missing ${re}\n${s}`);
    return /\[(e\d+)\]/.exec(line)[1];
  };
  let s = await read();
  assert.ok(!s.includes("topsecret") && !s.includes("shownsecret"));
  ok("password values not exposed, not even when revealed");
  for (const field of [/input:password/, /"Revealed"/, /"Card"/]) await assert.rejects(tool("type_text", { tabId: id, ref: refOf(s, field), text: "x" }), /reserved/);
  ok("password and card fields cannot be filled");
  await assert.rejects(tool("select_option", { tabId: id, ref: refOf(s, /"Expiry"/), option: "02" }), /reserved/);
  ok("card selects cannot be changed");
  await tool("type_text", { tabId: id, ref: refOf(s, /"Name"/), text: "Zoë 你好", submit: true });
  assert.match(await text(), /sent:Zoë 你好:true/);
  ok("typing and submitting with trusted events");
  await tool("type_text", { tabId: id, ref: refOf(s, /"Note"/), text: "def", replace: false });
  assert.match(await text(), /abcdef/);
  ok("appending to contenteditable");
  await tool("select_option", { tabId: id, ref: refOf(s, /"Color"/), option: "Blue" });
  assert.equal((await json("wait_for", { tabId: id, text: "color:b" })).found, true);
  ok("select and wait_for");
  await tool("click", { tabId: id, ref: refOf(s, /"Shadow"/) });
  assert.match(await read(), /shadow ok/);
  ok("shadow DOM");
  await assert.rejects(tool("click", { tabId: id, ref: refOf(s, /"Covered"/) }), /covered by/);
  ok("covered element reported");
  await tool("click", { tabId: id, ref: refOf(s, /"Delete"/) });
  assert.match(await text(), /conf:false/);
  ok("confirm() dismissed, not accepted");
  const log = await tool("console_logs", { tabId: id });
  for (const re of [/page start/, /boom/, /dialog dismissed/]) assert.match(log, re);
  ok("logs, exceptions and dialogs");
  const isJpeg = (data) => Buffer.from(data, "base64").subarray(0, 2).toString("hex") === "ffd8";
  assert.ok(isJpeg(await tool("screenshot", { tabId: id })));
  ok("screenshot");

  assert.equal(await front(), "User");
  ok("frozen tab used in the background, front tab never changed");
  assert.equal(await user.inputValue("#u"), "my text");
  assert.equal(await user.evaluate(() => document.activeElement.id), "u");
  ok("the user's field is untouched and still focused");
  await tool("click", { tabId: id, ref: refOf(s, /New tab/) });
  assert.equal(await front(), "User");
  ok("new tab opened by a click: the user's tab is restored");
  await sleep(700);
  const list = await tool("tabs_list");
  assert.match(list, /\/second/);
  assert.ok(!list.includes("popup.html"));
  ok("target=_blank inherited, the user's tabs hidden");
  const own = await ctx.newPage();
  await own.goto(A);
  assert.equal(((await tool("tabs_list")).match(/tabId/g) ?? []).length, 2);
  ok("the user's tab on the same site is not exposed");
  await user.bringToFront();
  await tool("tab_show", { tabId: id });
  assert.equal(await front(), "Test");
  const ownId = await ui.evaluate(async (url) => (await chrome.tabs.query({ url })).at(-1).id, A);
  assert.notEqual(ownId, id);
  await assert.rejects(tool("tab_show", { tabId: ownId }), /does not belong/);
  assert.equal(await front(), "Test");
  await user.bringToFront();
  ok("tab brought to the front on request, never one of the user's");

  // A link leads to a denied site
  await tool("click", { tabId: id, ref: refOf(s, /Other site/) });
  await assert.rejects(tool("page_read", { tabId: id }), /denied/);
  await assert.rejects(tool("screenshot", { tabId: id }), /denied/);
  ok("moved to a denied site: reading blocked");
  const hidden = await tool("tabs_list");
  assert.ok(hidden.includes(`localhost:${port}`) && !hidden.includes("Private title") && !hidden.includes("/other"));
  ok("title and full URL of a denied site hidden");
  await tool("tab_navigate", { tabId: id, to: A });
  const after = await tool("console_logs", { tabId: id });
  assert.ok(after.includes("page start") && !after.includes("other site log"));
  ok("logs of a denied site not returned");

  // Another extension opens a frame in the page, which blocks the debugger
  await tool("tab_navigate", { tabId: id, to: `${A}login` });
  s = await read();
  const before = (await tool("console_logs", { tabId: id })).split("\n").length;
  const login = ctx.pages().find((q) => q.url() === `${A}login`);
  const openFrame = async () => {
    await login.evaluate(() => document.activeElement.blur());
    await login.focus("#u");
    await sleep(500);
  };
  await openFrame();
  await assert.rejects(ui.evaluate((tabId) => chrome.debugger.sendCommand({ tabId }, "Page.enable"), id), /different extension|not attached/);
  ok("control: the frame of another extension blocks the debugger");
  assert.ok(isJpeg(await tool("screenshot", { tabId: id })));
  await tool("type_text", { tabId: id, ref: refOf(s, /"User"/), text: "ada" });
  await openFrame();
  await tool("click", { tabId: id, ref: refOf(s, /"Sign in"/) });
  assert.match(await text(), /login:ada/);
  ok("screenshot, typing and click work despite the frame");
  // Here the click itself opens the frame: depending on the moment, it completes or is reported as interrupted.
  await tool("click", { tabId: id, ref: refOf(s, /"User"/) }).catch((e) => assert.match(e.message, /interrupted/));
  assert.equal(await login.evaluate(() => document.activeElement.id), "u");
  assert.ok(isJpeg(await tool("screenshot", { tabId: id })));
  ok("click on a field that opens the frame: the field has the focus and the tab still works");
  await tool("type_text", { tabId: id, ref: refOf(s, /"Nickname"/), text: "yz", replace: false });
  assert.match(await read(), /"Nickname" value="xyz"/);
  ok("interrupted typing: confirmed by reading the field, text written once");
  await assert.rejects(tool("type_text", { tabId: id, ref: refOf(s, /"Short"/), text: "abc" }), /interrupted/);
  ok("interrupted typing with a different result: reported as an error");
  assert.equal((await tool("console_logs", { tabId: id })).split("\n").length, before);
  ok("logs not duplicated after attaching again");

  const state = () => ui.evaluate(() => chrome.runtime.sendMessage({ type: "state" }));
  const setToken = (token) => ui.evaluate((token) => chrome.runtime.sendMessage({ type: "token", token }), token);
  const token = await ui.evaluate(async () => (await chrome.storage.local.get("token")).token);
  await setToken("wrong");
  await sleep(6000);
  assert.deepEqual((await state()).sessions, []);
  await setToken(token);
  await sleep(1500);
  assert.match(await read(), /Login/);
  ok("short disconnection: tabs and approvals kept");

  // The desktop app starts the server twice.
  const app = { AGENT_IN_DIA_LABEL: "Claude app", AGENT_IN_DIA_SESSION: "parent" };
  const c2 = await startSession("second", app);
  const c3 = await startSession("second", app);
  await sleep(3500);
  for (const c of [c2, c3]) assert.equal((await json("status", {}, c)).connected, true);
  const labels = (await state()).sessions.map((q) => q.label).sort();
  assert.equal(labels.length, 2);
  assert.equal(labels[0], "Claude app");
  assert.match(labels[1], /^first \(port \d+\)$/);
  ok("sessions named after the project, or as the client asks; the desktop app listed once");
  await assert.rejects(tool("page_read", { tabId: id }, c2), /does not belong/);
  await assert.rejects(tool("tab_show", { tabId: id }, c2), /does not belong/);
  ok("parallel sessions isolated");
  await assert.rejects(answer("#deny", tool("tab_open", { url: A }, c2)), /denied/);
  assert.match(await read(), /Login/);
  ok("approvals and refusals stay in their session");
  await own.bringToFront();
  await ui.reload();
  await ui.click(`[aria-label="${await msg("shareWith", "Claude app")}"]`);
  await sleep(300);
  const shared = JSON.parse(/^\[$[^]*^\]$/m.exec(await tool("tabs_list", {}, c2))[0]);
  assert.deepEqual(shared.map((q) => [q.title, q.shared]), [["Test", true]]);
  assert.match(await tool("page_read", { tabId: shared[0].tabId }, c2), /Test/);
  await assert.rejects(tool("page_read", { tabId: shared[0].tabId }), /does not belong/);
  ok("tab shared with one session only");
  assert.match(await tool("page_read", { tabId: shared[0].tabId }, c3), /Test/);
  await c3.close();
  await sleep(500);
  assert.match(await tool("page_read", { tabId: shared[0].tabId }, c2), /Test/);
  ok("tab shared with the desktop app: usable by both its servers, and still there when one closes");
  await ui.click(`text=${await msg("takeBack")}`);
  await sleep(300);
  await assert.rejects(tool("page_read", { tabId: shared[0].tabId }, c2), /does not belong/);
  ok("shared tab taken back");
  const left = JSON.parse(await answer("#always", tool("tab_open", { url: B }, c2))).tabId;
  assert.equal((await json("tab_open", { url: B })).title, "Test");
  ok("always allowed: valid for every session");

  await tool("tab_show", { tabId: left }, c2);
  await c2.close();
  const closed = Date.now();
  await sleep(1000);
  const current = async () => (await state()).tab;
  assert.deepEqual([(await current()).id, (await current()).controlled], [left, true]);
  while ((await current()).controlled && Date.now() - closed < 80000) await sleep(1000);
  assert.equal((await current()).controlled, false);
  assert.ok(Date.now() - closed > 55000);
  await assert.rejects(tool("page_read", { tabId: left }), /does not belong/);
  const [{ sid }] = (await state()).sessions;
  await ui.evaluate((m) => chrome.runtime.sendMessage({ type: "share", ...m }), { tabId: left, sid, origin: new URL(B).origin });
  assert.match(await tool("page_read", { tabId: left }), /Test/);
  assert.match(await read(), /Login/);
  ok("session closed: a minute later its tab is the user's again and can be shared with another session");

  // By now the extension has looked for a server many times on ports where there is none.
  const errors = await manager.evaluate(async (id) => (await chrome.developerPrivate.getExtensionInfo(id)).runtimeErrors.map((e) => e.message), ID);
  assert.deepEqual(errors, []);
  ok("no errors listed for the extension");

  if (!process.env.SKIP_DIAG) {
    const diag = await ctx.newPage();
    await diag.goto(`chrome-extension://${ID}/diag.html`);
    await diag.click("#run");
    await diag.waitForSelector("#copy", { timeout: 180000 });
    console.log((await diag.textContent("#out")).replace(/^/gm, "   "));
    ok("diagnostics completed");
  }

  const popup = await ctx.newPage();
  await popup.goto(setup);
  const wrongToken = () => popup.evaluate(async () => (await chrome.runtime.sendMessage({ type: "state" })).authError);
  assert.equal(await wrongToken(), false);
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "token", token: "wrong" }));
  assert.equal(await wrongToken(), true);
  await c1.close();
  for (let i = 0; i < 50 && (await wrongToken()); i++) await sleep(200);
  assert.equal(await wrongToken(), false);
  ok("wrong token reported, and only while that server is there");

  await ctx.close();
  const alone = await startSession("alone");
  await assert.rejects(tool("tabs_list", {}, alone), /not connected/);
  await alone.close();
  ok("browser closed: clear error");
  console.log(`\n${passed} checks passed`);
} finally {
  await ctx.close().catch(() => {});
  await c1.close();
  web.close();
}
process.exit(0);
