// Checks background use without Playwright, which would alter visibility and throttling.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { EXT } from "./isolated.mjs";

const ID = "onogfjecbejkeccmflpmpdnhapbppfkp";
const DEVTOOLS = "http://127.0.0.1:9555/json";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const html = `<title>P</title><button onclick="document.title='click:'+event.isTrusted" style="position:fixed;inset:0">B</button>`;
const web = createServer((q, r) => (r.setHeader("content-type", "text/html"), r.end(html)));
await new Promise((r) => web.listen(0, r));
const url = `http://127.0.0.1:${web.address().port}/`;

const profile = mkdtempSync(join(tmpdir(), "profile-"));
const browser = spawn(
  process.env.CHROMIUM,
  ["--no-sandbox", "--no-first-run", "--use-mock-keychain", "--remote-debugging-port=9555", `--user-data-dir=${profile}`, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "about:blank"],
  { stdio: "ignore" },
);
let target;
for (let i = 0; i < 40 && !target; i++) {
  await sleep(500);
  const list = await fetch(DEVTOOLS).then((r) => r.json()).catch(() => []);
  // The service worker is listed only once the extension is loaded.
  if (list.some((x) => x.url.includes(ID))) target = await fetch(`${DEVTOOLS}/new?chrome-extension://${ID}/diag.html`, { method: "PUT" }).then((r) => r.json());
}
if (!target) {
  browser.kill();
  throw new Error("extension not loaded");
}
await sleep(1000);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.on("open", r));
const evaluate = (f, arg) =>
  new Promise((res, rej) => {
    ws.once("message", (d) => {
      const m = JSON.parse(d).result;
      m.exceptionDetails ? rej(new Error(m.exceptionDetails.exception.description)) : res(m.result.value);
    });
    const expression = `(${f})(${JSON.stringify(arg)})`;
    ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  });

const results = await evaluate(async (url) => {
  const limit = (p, ms = 3000) => Promise.race([p, new Promise((_, j) => setTimeout(() => j(new Error("timeout")), ms))]).then((v) => v ?? "ok", (e) => `failed: ${e.message}`);
  const run = async (wake, frozen) => {
    const { id } = await chrome.tabs.create({ url, active: false });
    await new Promise((r) => setTimeout(r, 1500));
    const send = (method, params = {}) => chrome.debugger.sendCommand({ tabId: id }, method, params);
    const inPage = async (func) => (await limit(chrome.scripting.executeScript({ target: { tabId: id }, func })))?.[0]?.result ?? "failed";
    await chrome.debugger.attach({ tabId: id }, "1.3");
    if (frozen) await send("Page.setWebLifecycleState", { state: "frozen" });
    if (wake) {
      await send("Page.setWebLifecycleState", { state: "active" });
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
    }
    const o = {};
    o.visibility = await inPage(() => document.visibilityState);
    o.frame = await inPage(() => new Promise((r) => requestAnimationFrame(() => r("ok"))));
    const mouse = { x: 50, y: 50, button: "left", clickCount: 1 };
    o.press = await limit(send("Input.dispatchMouseEvent", { type: "mousePressed", ...mouse }).then(() => "ok"));
    o.release = await limit(send("Input.dispatchMouseEvent", { type: "mouseReleased", ...mouse }).then(() => "ok"));
    // Same limit as the extension: right after a freeze, a slow machine can need more than 3 s.
    const shoot = () => limit(send("Page.captureScreenshot", { format: "jpeg" }).then((r) => `ok ${r.data.length}`), wake ? 10000 : 3000);
    o.shot = await shoot();
    // The browser rarely loses a capture. Asking again is harmless, and the table shows it.
    if (wake && o.shot === "failed: timeout") o.shot = `${await shoot()} (second try)`;
    const tab = await chrome.tabs.get(id);
    o.title = tab.title;
    o.active = tab.active;
    await chrome.debugger.detach({ tabId: id }).catch(() => {});
    await chrome.tabs.remove(id);
    return o;
  };
  return {
    "no wake-up": await run(false, false),
    "no wake-up, frozen": await run(false, true),
    "wake-up": await run(true, false),
    "wake-up, frozen": await run(true, true),
  };
}, url);
console.table(results);
browser.kill();
web.close();
const good = (o) => o.frame === "ok" && o.title === "click:true" && o.shot.startsWith("ok") && !o.active;
process.exit(good(results["wake-up"]) && good(results["wake-up, frozen"]) ? 0 : 1);
