import { localize, t } from "./i18n";

localize();
// The report stays in English, so that it can be pasted into an issue.
// Checks which APIs really work in this browser, one at a time and with a time limit.
const out = document.getElementById("out")!;
const copy = document.getElementById("copy") as HTMLButtonElement;
const run = document.getElementById("run") as HTMLButtonElement;
const lines: string[] = [];
const put = (s: string) => {
  lines.push(s);
  out.textContent = lines.join("\n");
};
async function step<T>(name: string, f: () => Promise<T>, show: (v: T) => string = () => ""): Promise<T | undefined> {
  const t0 = performance.now();
  try {
    const v = await Promise.race([f(), new Promise<never>((_, r) => setTimeout(() => r(new Error("no response within 8 s")), 8000))]);
    put(`OK      ${name}  ${Math.round(performance.now() - t0)} ms  ${show(v)}`);
    return v;
  } catch (e) {
    put(`ERROR   ${name}  ${(e as Error).message}`);
    return undefined;
  }
}
run.onclick = async () => {
  run.disabled = true;
  lines.length = 0;
  put(navigator.userAgent);
  put("\nRequired by Agent in Dia");
  await step("tabs.query", () => chrome.tabs.query({}), (t) => `${t.length} tabs`);
  const tab = await step("tabs.create", () => chrome.tabs.create({ url: "https://example.com", active: true }), (t) => `id ${t.id}`);
  const id = tab?.id;
  if (id !== undefined) {
    await new Promise((r) => setTimeout(r, 2500));
    await step("tabs.get", () => chrome.tabs.get(id), (t) => `${t.status} ${t.url}`);
    await step("tabs.update", () => chrome.tabs.update(id, { active: true }));
    await step("scripting.executeScript", () => chrome.scripting.executeScript({ target: { tabId: id }, func: () => document.title }), (r) => String(r[0]?.result));
    await step("token closed to scripts in pages", async () => {
      const func = () => chrome.storage.local.get("token").then(() => "readable", () => "refused");
      const [r] = await chrome.scripting.executeScript({ target: { tabId: id }, func });
      if (r?.result !== "refused") throw new Error("storage.local can be read from a page");
    });
    await step("debugger.attach", () => chrome.debugger.attach({ tabId: id }, "1.3"));
    await step("debugger Page.enable", () => chrome.debugger.sendCommand({ tabId: id }, "Page.enable"));
    await step("debugger captureScreenshot", () => chrome.debugger.sendCommand({ tabId: id }, "Page.captureScreenshot", { format: "jpeg" }) as Promise<any>, (r) => `${r.data.length} characters`);
    await step("debugger dispatchMouseEvent", () => chrome.debugger.sendCommand({ tabId: id }, "Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }));
    await step("debugger.detach", () => chrome.debugger.detach({ tabId: id }));
    put("\nNot used, only to understand Claude in Chrome");
    await step("tabs.group", () => chrome.tabs.group({ tabIds: [id] }) as Promise<number>, (g) => `group ${g}`);
    await step("tabs.remove", () => chrome.tabs.remove(id));
  }
  put("\nBackground use (if it fails, Agent in Dia brings the tab to the front)");
  const bg = await step("tabs.create in the background", () => chrome.tabs.create({ url: "https://example.com", active: false }), (t) => `active: ${t.active}`);
  if (bg?.id !== undefined) {
    const b = bg.id;
    const frame = () => chrome.scripting.executeScript({ target: { tabId: b }, func: () => new Promise((r) => requestAnimationFrame(() => r(true))) });
    const cmd = (m: string, p: object = {}) => chrome.debugger.sendCommand({ tabId: b }, m, p as any) as Promise<any>;
    put("        waiting 45 s, to give the browser time to freeze it");
    await new Promise((r) => setTimeout(r, 45000));
    await step("debugger.attach", () => chrome.debugger.attach({ tabId: b }, "1.3"));
    await step("setWebLifecycleState", () => cmd("Page.setWebLifecycleState", { state: "active" }));
    await step("setFocusEmulationEnabled", () => cmd("Emulation.setFocusEmulationEnabled", { enabled: true }));
    await step("frame produced", frame);
    await step("dispatchMouseEvent", () => cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }));
    await step("captureScreenshot", () => cmd("Page.captureScreenshot", { format: "jpeg" }), (r) => `${r.data.length} characters`);
    await step("still in the background", async () => {
      if ((await chrome.tabs.get(b)).active) throw new Error("the browser brought it to the front");
    });
    await step("debugger.detach", () => chrome.debugger.detach({ tabId: b }));
    await step("tabs.remove", () => chrome.tabs.remove(b));
  }
  put("\nDone");
  run.disabled = false;
  copy.hidden = false;
};
copy.onclick = async () => {
  await navigator.clipboard.writeText(lines.join("\n"));
  copy.textContent = t("diagCopied");
};
