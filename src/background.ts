import { PORTS, clientProof, isOlder, serverProof, type ToExtension, type ToServer } from "./protocol";
import * as page from "./page";

// ---------------------------------------------------------------- state

type Decision = "session" | "always" | "deny";
/** Decisions are per origin: the same host over http and https is two different sites. */
interface Consent {
  allowed: string[];
  denied: string[];
}
interface State {
  /** tabId -> session that opened it */
  owned: Record<number, string>;
  /** tabId -> session the user shared it with */
  shared: Record<number, string>;
  /** session -> its decisions, kept until the browser closes */
  consents: Record<string, Consent>;
  /** session -> when it was first found disconnected */
  gone: Record<string, number>;
}
const S: State = { owned: {}, shared: {}, consents: {}, gone: {} };
/** Origins allowed for every session, kept on disk. */
let always: string[] = [];
const loaded = (async () => {
  // By default scripts injected into pages can read storage.local, which holds the token.
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  Object.assign(S, (await chrome.storage.session.get("state")).state ?? {});
  always = ((await chrome.storage.local.get("always")).always as string[] | undefined) ?? [];
})();
const save = () => chrome.storage.session.set({ state: S });
const consentOf = (sid: string) => (S.consents[sid] ??= { allowed: [], denied: [] });

/** Some browser APIs may never settle, so every call has a name and a time limit. */
function within<T>(name: string, p: Promise<T>, ms = 10000): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([
    p.catch((e) => {
      throw new Error(`${name}: ${e?.message ?? e}`);
    }),
    new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error(`${name}: no response from the browser within ${ms / 1000} s`)), ms))),
  ]).finally(() => clearTimeout(t));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- per-site approval

const asks = new Map<string, { promise: Promise<Decision>; resolve: (d: Decision) => void }>();

function originOf(url: string | undefined): string {
  let u: URL;
  try {
    u = new URL(url ?? "");
  } catch {
    throw new Error("Invalid URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`Only http and https pages are allowed, not ${u.protocol}`);
  return u.origin;
}
function isAllowed(sid: string, origin: string) {
  const { allowed, denied } = consentOf(sid);
  return !denied.includes(origin) && (always.includes(origin) || allowed.includes(origin));
}
const askKey = (sid: string, origin: string) => `${sid} ${origin}`;

/** Sessions to tell once no approval page is left: going back earlier would hide the next one. */
let asked: Ctx[] = [];

async function authorize(origin: string, c: Ctx) {
  const { sid, label } = c;
  if (isAllowed(sid, origin)) return;
  if (consentOf(sid).denied.includes(origin)) throw new Error(`The user denied access to ${origin}. They can change this from the Agent in Dia popup.`);
  const id = askKey(sid, origin);
  let ask = asks.get(id);
  if (!ask) {
    let resolve!: (d: Decision) => void;
    const promise = new Promise<Decision>((r) => (resolve = r));
    ask = { promise, resolve };
    asks.set(id, ask);
    const q = new URLSearchParams({ sid, origin, label });
    const [prev] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    const tab = await within("tabs.create", chrome.tabs.create({ url: chrome.runtime.getURL(`approve.html?${q}`), active: true })).catch((e) => {
      asks.delete(id);
      throw e;
    });
    void chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    asked.push(c);
    c.asking();
    void promise.finally(async () => {
      asks.delete(id);
      const back = tab.id !== undefined && !!(await chrome.tabs.get(tab.id).catch(() => null))?.active;
      if (prev?.id !== undefined) await chrome.tabs.update(prev.id, { active: true }).catch(() => {});
      if (tab.id !== undefined) await chrome.tabs.remove(tab.id).catch(() => {});
      if (asks.size) return;
      for (const a of asked) a.answered(back);
      asked = [];
    });
  }
  const d = await Promise.race([ask.promise, sleep(90000).then(() => null)]);
  if (d === null) {
    ask.resolve("deny"); // closes the request without storing a refusal
    throw new Error(`The access request for ${origin} was not answered. Tell the user before trying again.`);
  }
  if (d === "deny") throw new Error(`The user denied access to ${origin}.`);
}

const without = (list: string[], origin: string) => list.filter((o) => o !== origin);

async function decide(sid: string, origin: string, d: Decision) {
  const c = consentOf(sid);
  c.allowed = without(c.allowed, origin);
  c.denied = without(c.denied, origin);
  if (d === "session") c.allowed.push(origin);
  if (d === "deny") c.denied.push(origin);
  if (d === "always") {
    always = [...without(always, origin), origin];
    for (const other of Object.values(S.consents)) other.denied = without(other.denied, origin);
  }
  await Promise.all([save(), chrome.storage.local.set({ always })]);
  if (d !== "always") return asks.get(askKey(sid, origin))?.resolve(d);
  for (const [id, ask] of asks) if (id.endsWith(` ${origin}`)) ask.resolve(d);
}
async function forget(sid: string | undefined, origin: string) {
  if (sid === undefined) always = without(always, origin);
  else {
    const c = consentOf(sid);
    c.allowed = without(c.allowed, origin);
    c.denied = without(c.denied, origin);
  }
  await Promise.all([save(), chrome.storage.local.set({ always })]);
}

// ---------------------------------------------------------------- tabs and debugger

const attached = new Set<number>();
const controlled = (tabId: number) => tabId in S.owned || tabId in S.shared;
const usableBy = (sid: string, tabId: number) => S.owned[tabId] === sid || S.shared[tabId] === sid;

interface TabLog {
  /** Entries keep the origin they came from, so that one site's logs are never returned for another. */
  entries: { origin: string; line: string }[];
  /** execution context id -> origin */
  contexts: Map<number, string>;
  last: number;
  /** Runtime.enable replays old messages: those up to this timestamp were already recorded. */
  replayed: number;
}
const logs = new Map<number, TabLog>();
function logOf(tabId: number): TabLog {
  let l = logs.get(tabId);
  if (!l) logs.set(tabId, (l = { entries: [], contexts: new Map(), last: 0, replayed: 0 }));
  return l;
}
function addLog(l: TabLog, origin: string, line: string) {
  l.entries.push({ origin, line: line.slice(0, 2000) });
  if (l.entries.length > 500) l.entries.shift();
}
function originOrNone(url: string | undefined): string {
  try {
    return originOf(url);
  } catch {
    return "";
  }
}

/** The debugger was detached halfway: unlike a refused command, this one may have run and must not be repeated. */
class Interrupted extends Error {}

const command = <T = any>(tabId: number, method: string, params: object = {}) =>
  within(`debugger ${method}`, chrome.debugger.sendCommand({ tabId }, method, params as any) as Promise<unknown>).catch((e: Error) => {
    if (!e.message.includes("Detached while handling command")) throw e;
    throw new Interrupted(`${method} was interrupted. The action may have run: check the page before trying again.`);
  }) as Promise<T>;

async function openDebugger(tabId: number) {
  if (attached.has(tabId)) return;
  if (!controlled(tabId)) throw new Error(`Tab ${tabId} is no longer available: the user took it back.`);
  try {
    await within("debugger.attach", chrome.debugger.attach({ tabId }, "1.3"));
  } catch (e) {
    const { message } = e as Error;
    throw new Error(/another debugger/i.test(message) ? `${message} Close DevTools on this tab.` : message);
  }
  attached.add(tabId);
  const l = logOf(tabId);
  l.replayed = l.last;
  l.contexts.clear();
  try {
    await command(tabId, "Page.enable");
    await command(tabId, "Runtime.enable");
  } catch (e) {
    await detach(tabId);
    throw e;
  }
}
async function detach(tabId: number) {
  if (attached.delete(tabId)) await chrome.debugger.detach({ tabId }).catch(() => {});
}

/** Both errors mean that the browser refused the command without running it, so repeating it is safe. */
const REFUSED = /URL of different extension|Debugger is not attached/;

/**
 * Chromium blocks the debugger on the whole tab while the page holds a frame of another extension, such as the
 * suggestions a password manager opens on a login field. Those frames are removed and the command is sent again.
 */
async function unblocked<T>(tabId: number, run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt === 5 || !REFUSED.test((e as Error).message)) throw e;
      await within("scripting.executeScript", chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: page.removeForeignFrames }));
      await sleep(100);
    }
  }
}

const attach = (tabId: number) => unblocked(tabId, () => openDebugger(tabId));

async function wake(tabId: number) {
  await command(tabId, "Page.setWebLifecycleState", { state: "active" });
  await command(tabId, "Emulation.setFocusEmulationEnabled", { enabled: true });
}

const cdp = <T = any>(tabId: number, method: string, params: object = {}): Promise<T> =>
  unblocked(tabId, async () => {
    if (!attached.has(tabId)) {
      await openDebugger(tabId);
      if (!(await within("tabs.get", chrome.tabs.get(tabId))).active) await wake(tabId);
    }
    return command<T>(tabId, method, params);
  });

chrome.debugger.onEvent.addListener((src, method, p: any) => {
  const id = src.tabId;
  if (id === undefined || !attached.has(id)) return;
  const l = logOf(id);
  const record = (contextId: number | undefined, line: string) => {
    if (p.timestamp <= l.replayed) return;
    l.last = Math.max(l.last, p.timestamp);
    addLog(l, l.contexts.get(contextId ?? -1) ?? "", line);
  };
  switch (method) {
    case "Runtime.executionContextCreated":
      l.contexts.set(p.context.id, originOrNone(p.context.origin));
      break;
    case "Runtime.executionContextsCleared":
      l.contexts.clear();
      break;
    case "Runtime.consoleAPICalled":
      record(p.executionContextId, `[${p.type}] ${p.args.map((a: any) => a.value ?? a.description ?? a.type).join(" ")}`);
      break;
    case "Runtime.exceptionThrown":
      record(p.exceptionDetails.executionContextId, `[exception] ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
      break;
    case "Page.javascriptDialogOpening":
      // An open dialog blocks the page. It is always dismissed: confirming is up to the user.
      addLog(l, originOrNone(p.url), `[dialog dismissed] ${p.type}: ${p.message}`);
      void cdp(id, "Page.handleJavaScriptDialog", { accept: p.type === "alert" }).catch(() => {});
  }
});
chrome.debugger.onDetach.addListener((src, reason) => {
  if (src.tabId === undefined) return;
  attached.delete(src.tabId);
  // "Cancel" on the debugging banner means the user takes the tab back.
  if (reason === "canceled_by_user") void revoke(src.tabId);
});
async function revoke(tabId: number) {
  await loaded;
  delete S.owned[tabId];
  delete S.shared[tabId];
  await save();
  await detach(tabId);
}
chrome.tabs.onRemoved.addListener((id) => {
  attached.delete(id);
  logs.delete(id);
  void loaded.then(() => {
    if (!controlled(id)) return;
    delete S.owned[id];
    delete S.shared[id];
    return save();
  });
});
// Tabs opened by a controlled page (target=_blank) stay with the same session.
// openerTabId is not usable here: Chromium also sets it on tabs the user opens by hand.
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => {
  void loaded.then(() => {
    const sid = S.owned[d.sourceTabId];
    if (!sid) return;
    S.owned[d.tabId] = sid;
    return save();
  });
});

const activeIn = async (windowId: number) => (await within("tabs.query", chrome.tabs.query({ active: true, windowId })))[0]?.id;

/**
 * Makes a tab usable without bringing it to the front. Background tabs may be frozen and produce no frames, which
 * would leave clicks and screenshots hanging. If waking the tab is not enough, it is brought to the front.
 */
async function awake(tabId: number) {
  if ((await within("tabs.get", chrome.tabs.get(tabId))).active) return;
  try {
    await unblocked(tabId, async () => {
      await openDebugger(tabId);
      await wake(tabId);
    });
    await within("frame", chrome.scripting.executeScript({ target: { tabId }, func: page.nextFrame }), 1500);
  } catch {
    await within("tabs.update", chrome.tabs.update(tabId, { active: true }));
  }
}

/** If the action opens one of Claude's tabs over the one the user was viewing, the user's tab is restored. */
async function quietly<T>(tabId: number, run: () => Promise<T>): Promise<T> {
  const { windowId } = await within("tabs.get", chrome.tabs.get(tabId));
  const before = await activeIn(windowId);
  const r = await run();
  const now = await activeIn(windowId);
  if (before !== undefined && before !== tabId && now !== before && now !== undefined && now in S.owned)
    await within("tabs.update", chrome.tabs.update(before, { active: true })).catch(() => {});
  return r;
}

interface Ctx {
  sid: string;
  label: string;
  /** Tells the server that the user has to answer, so that it brings the browser to the front. */
  asking: () => void;
  answered: (back: boolean) => void;
}

/** Single point of control: the tab belongs to this session or was shared, and its site is approved. */
async function access(tabId: number, c: Ctx): Promise<{ id: number; origin: string }> {
  if (!usableBy(c.sid, tabId)) throw new Error(`Tab ${tabId} does not belong to this session. Use tabs_list.`);
  const origin = originOf((await within("tabs.get", chrome.tabs.get(tabId))).url);
  await authorize(origin, c);
  await awake(tabId);
  if (originOf((await within("tabs.get", chrome.tabs.get(tabId))).url) !== origin) throw new Error("The tab moved to another site: try again.");
  return { id: tabId, origin };
}

async function inject<A extends unknown[], T>(t: { id: number; origin: string }, func: (origin: string, ...a: A) => page.PageResult<T>, ...args: A): Promise<T> {
  const [r] = await within("scripting.executeScript", chrome.scripting.executeScript({ target: { tabId: t.id }, func: func as any, args: [t.origin, ...args] as any }));
  const v = r?.result as page.PageResult<T> | undefined;
  if (!v) throw new Error("The page did not respond.");
  if (!v.ok) throw new Error(v.error);
  return v.value;
}

async function settled(tabId: number, ms = 15000) {
  const end = Date.now() + ms;
  await sleep(250);
  let t = await within("tabs.get", chrome.tabs.get(tabId));
  while (t.status !== "complete" && Date.now() < end) {
    await sleep(150);
    t = await within("tabs.get", chrome.tabs.get(tabId));
  }
  return t;
}
/** The title and full URL are given only for approved sites; otherwise just the origin. */
function describe(t: chrome.tabs.Tab, sid: string) {
  const origin = originOrNone(t.url);
  return isAllowed(sid, origin) ? { tabId: t.id, url: t.url, title: t.title } : { tabId: t.id, origin, note: "site not approved yet" };
}
async function summary(tabId: number, { sid }: Ctx, extra: object = {}) {
  const t = await settled(tabId, 8000);
  return { ...describe(t, sid), loaded: t.status === "complete", ...extra };
}

const KEYS: Record<string, [code: string, vk: number, text?: string]> = {
  Enter: ["Enter", 13, "\r"], Tab: ["Tab", 9], Escape: ["Escape", 27], Backspace: ["Backspace", 8], Delete: ["Delete", 46], Space: ["Space", 32, " "],
  ArrowUp: ["ArrowUp", 38], ArrowDown: ["ArrowDown", 40], ArrowLeft: ["ArrowLeft", 37], ArrowRight: ["ArrowRight", 39],
  Home: ["Home", 36], End: ["End", 35], PageUp: ["PageUp", 33], PageDown: ["PageDown", 34],
};
async function key(tabId: number, name: string) {
  const k = KEYS[name];
  if (!k) throw new Error(`Unsupported key: ${name}. Allowed: ${Object.keys(KEYS).join(", ")}.`);
  const [code, vk, text] = k;
  const base = { key: name === "Space" ? " " : name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp(tabId, "Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text } : {}) });
  await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
}

// ---------------------------------------------------------------- tool

const tools: Record<string, (a: any, c: Ctx) => Promise<unknown>> = {
  async tabs_list(_, c) {
    const out = [];
    for (const t of await within("tabs.query", chrome.tabs.query({}))) {
      if (t.id === undefined || !usableBy(c.sid, t.id)) continue;
      out.push({ ...describe(t, c.sid), shared: t.id in S.shared });
    }
    return out;
  },
  async tab_open({ url }, c) {
    await authorize(originOf(url), c);
    const t = await within("tabs.create", chrome.tabs.create({ url: "about:blank", active: false }));
    if (t.id === undefined) throw new Error("tabs.create: the browser returned no tab ID.");
    S.owned[t.id] = c.sid;
    await save();
    // Attached before loading, so that the first log messages are not lost.
    await attach(t.id);
    await within("tabs.update", chrome.tabs.update(t.id, { url }));
    return summary(t.id, c);
  },
  async tab_navigate({ tabId, to }, c) {
    if (!usableBy(c.sid, tabId)) throw new Error(`Tab ${tabId} does not belong to this session. Use tabs_list.`);
    if (to === "back") await within("tabs.goBack", chrome.tabs.goBack(tabId));
    else if (to === "forward") await within("tabs.goForward", chrome.tabs.goForward(tabId));
    else if (to === "reload") await within("tabs.reload", chrome.tabs.reload(tabId));
    else {
      await authorize(originOf(to), c);
      await within("tabs.update", chrome.tabs.update(tabId, { url: to }));
    }
    return summary(tabId, c);
  },
  async tab_show({ tabId }, c) {
    if (!usableBy(c.sid, tabId)) throw new Error(`Tab ${tabId} does not belong to this session. Use tabs_list.`);
    await within("tabs.update", chrome.tabs.update(tabId, { active: true }));
    const t = await within("tabs.get", chrome.tabs.get(tabId));
    await within("windows.update", chrome.windows.update(t.windowId, { focused: true }));
    return describe(t, c.sid);
  },
  async tab_close({ tabId }, c) {
    if (S.owned[tabId] !== c.sid) throw new Error("Only tabs opened by this session can be closed.");
    await detach(tabId);
    await within("tabs.remove", chrome.tabs.remove(tabId));
    return { closed: tabId };
  },
  async page_read({ tabId, mode, offset }, c) {
    const t = await access(tabId, c);
    const s = mode === "text" ? await inject(t, page.readText) : await inject(t, page.readInteractive);
    const end = offset + 25000;
    return s.slice(offset, end) + (s.length > end ? `\n[... continues: offset=${end}, total ${s.length}]` : "");
  },
  async click({ tabId, ref }, c) {
    const t = await access(tabId, c);
    await attach(t.id);
    const { x, y } = await inject(t, page.target, ref, "click");
    const m = { x, y, button: "left", clickCount: 1 };
    return quietly(t.id, async () => {
      await cdp(t.id, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      // Pressing can focus a field and open another extension's frame, which interrupts the command. The button still
      // has to be released, and releasing it is harmless if the press never arrived.
      await cdp(t.id, "Input.dispatchMouseEvent", { type: "mousePressed", buttons: 1, ...m }).catch((e) => {
        if (!(e instanceof Interrupted)) throw e;
      });
      await cdp(t.id, "Input.dispatchMouseEvent", { type: "mouseReleased", ...m });
      return summary(t.id, c);
    });
  },
  async type_text({ tabId, ref, text, replace, submit }, c) {
    const t = await access(tabId, c);
    await attach(t.id);
    await inject(t, page.target, ref, replace ? "type" : "append");
    if (text) {
      const before = replace ? "" : await inject(t, page.fieldText, ref);
      await cdp(t.id, "Input.insertText", { text }).catch(async (e) => {
        if (!(e instanceof Interrupted)) throw e;
        // The insertion is never repeated: it succeeded only if the field holds exactly the expected text.
        await sleep(100);
        if ((await inject(t, page.fieldText, ref).catch(() => null)) !== before + text) throw e;
      });
    } else if (replace) await key(t.id, "Backspace");
    return quietly(t.id, async () => {
      if (submit) await key(t.id, "Enter");
      return summary(t.id, c);
    });
  },
  async select_option({ tabId, ref, option }, c) {
    const t = await access(tabId, c);
    return summary(tabId, c, { selected: await inject(t, page.selectOption, ref, option) });
  },
  async press_key({ tabId, key: k }, c) {
    const t = await access(tabId, c);
    await attach(t.id);
    return quietly(t.id, async () => {
      await key(t.id, k);
      return summary(t.id, c);
    });
  },
  async scroll({ tabId, pixels }, c) {
    return inject(await access(tabId, c), page.scrollPage, pixels);
  },
  async wait_for({ tabId, text, timeoutMs }, c) {
    const end = Date.now() + timeoutMs;
    const t = await access(tabId, c);
    do {
      if (await inject(t, page.hasText, text)) return { found: true };
      await sleep(250);
    } while (Date.now() < end);
    return { found: false };
  },
  async screenshot({ tabId }, c) {
    const t = await access(tabId, c);
    await attach(t.id);
    const v = await inject(t, page.viewport);
    const r = await cdp<{ data: string }>(t.id, "Page.captureScreenshot", { format: "jpeg", quality: 75, clip: { x: v.x, y: v.y, width: v.w, height: v.h, scale: 1 / v.dpr } });
    // If the tab navigated during the capture, the image may show another site.
    await inject(t, page.viewport);
    return r.data;
  },
  async console_logs({ tabId, contains, limit }, c) {
    const t = await access(tabId, c);
    const fresh = !attached.has(t.id);
    await attach(t.id);
    const l = logOf(t.id)
      .entries.filter((e) => e.origin === t.origin && (!contains || e.line.includes(contains)))
      .slice(-limit)
      .map((e) => e.line);
    return l.join("\n") || (fresh ? "(recording started now: reload the page to see its first messages)" : "(no messages)");
  },
};

// ---------------------------------------------------------------- connection to the MCP servers

const conns = new Map<number, { ws: WebSocket; sid: string; label: string; ready: boolean; version?: string }>();
/** The desktop app runs the server twice: both processes give the same session ID and count as one session. */
const portsOf = (sid: string) => [...conns].filter(([, c]) => c.ready && c.sid === sid).map(([port]) => port);
/** The port, also returned by the status tool, tells apart two sessions of the same project. */
function labelOf({ sid, label }: { sid: string; label: string }) {
  const ports = portsOf(sid);
  return ports.length === 1 ? `${label} (port ${ports[0]})` : label;
}

const started = Date.now();
/**
 * Gives the tabs of a closed session back to the user and drops its approvals. The wait covers a short disconnection,
 * and a worker that has just started has not had the time to reconnect yet.
 */
async function sweep() {
  const now = Date.now();
  let changed = false;
  for (const sid of new Set([...Object.values(S.owned), ...Object.values(S.shared), ...Object.keys(S.consents), ...Object.keys(S.gone)])) {
    const since = S.gone[sid];
    if (portsOf(sid).length) {
      if (since === undefined) continue;
      delete S.gone[sid];
    } else if (since === undefined) S.gone[sid] = now;
    else if (now - since < 60000 || now - started < 5000) continue;
    else {
      for (const tabs of [S.owned, S.shared])
        for (const id of Object.keys(tabs).map(Number)) {
          if (tabs[id] !== sid) continue;
          delete tabs[id];
          void detach(id);
        }
      delete S.consents[sid];
      delete S.gone[sid];
    }
    changed = true;
  }
  if (changed) await save();
}
/** Ports whose server has another token. Not always the user's mistake: it may be a server with its own data folder. */
const rejected = new Set<number>();

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(token: string, msg: string) {
  const e = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", e.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, e.encode(msg)));
}

const probing = new Set<number>();
/**
 * Tells whether a WebSocket server is there. The browser lists every refused WebSocket among the extension's errors, but
 * not a refused fetch, and most of the time no session is open.
 */
async function listening(port: number) {
  const r = await fetch(`http://127.0.0.1:${port}/`, { cache: "no-store", credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(2000) }).catch(() => null);
  return r?.status === 426;
}

let shown = 0;
/**
 * Brings up the page that takes the token. Any local process can ask for it, because nothing is proven before pairing:
 * the page itself gives nothing away, and it comes up at most twice a minute.
 */
async function showPairing() {
  if (Date.now() - shown < 30000) return;
  shown = Date.now();
  const url = chrome.runtime.getURL("popup.html");
  const [open] = await chrome.tabs.query({ url });
  const tab = open?.id !== undefined ? await chrome.tabs.update(open.id, { active: true }) : await chrome.tabs.create({ url });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true });
}

const OWN_VERSION = chrome.runtime.getManifest().version;

async function connect(port: number, token: string | undefined) {
  if (conns.has(port) || probing.has(port)) return;
  probing.add(port);
  const found = await listening(port).finally(() => probing.delete(port));
  if (!found) return void rejected.delete(port);
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const conn: NonNullable<ReturnType<typeof conns.get>> = { ws, sid: "", label: "", ready: false };
  conns.set(port, conn);
  const send = (m: ToServer) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  let sid = "";
  // Without a token there is nothing to prove: the server only learns that the extension is there, and closes.
  ws.onopen = () => send({ t: "hello", nonce, ...(token ? {} : { unpaired: true }) });
  ws.onclose = () => {
    conns.delete(port);
    // Session over: the debugger and its banner leave its tabs, which stay open.
    if (sid && !portsOf(sid).length) for (const id of attached) if (usableBy(sid, id)) void detach(id);
  };
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data) as ToExtension;
    if (!token) {
      if (m.t === "pair") void showPairing();
      return ws.close();
    }
    if (m.t === "challenge" && !sid) {
      // The server must prove it knows the token too, or whoever holds the port could drive the browser.
      if (m.mac !== (await hmac(token, serverProof(port, nonce, m.nonce)))) {
        rejected.add(port);
        if (m.pair) void showPairing();
        return ws.close();
      }
      sid = conn.sid = m.sid;
      conn.label = m.label;
      return send({ t: "auth", mac: await hmac(token, clientProof(port, nonce, m.nonce)), browser: navigator.userAgent, version: OWN_VERSION });
    }
    if (!sid) return ws.close();
    if (m.t === "ready") {
      conn.ready = true;
      conn.version = m.version;
      rejected.delete(port);
    }
    if (m.t === "ping") send({ t: "pong" });
    if (m.t === "req" && conn.ready) {
      await loaded;
      try {
        const f = Object.hasOwn(tools, m.tool) ? tools[m.tool] : undefined;
        if (!f) throw new Error(`Unknown tool: ${m.tool}`);
        const c: Ctx = { sid, label: labelOf(conn), asking: () => send({ t: "asking" }), answered: (back) => send({ t: "answered", back }) };
        send({ t: "res", id: m.id, ok: true, result: await f(m.args, c) });
      } catch (e) {
        send({ t: "res", id: m.id, ok: false, error: (e as Error).message });
      }
    }
  };
}
/** The files on disk may be newer than the code that is running, which changes only when the user reloads the extension. */
async function showUpdate() {
  const { version } = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" }).then((r) => r.json());
  await chrome.action.setBadgeText({ text: version === OWN_VERSION ? "" : "↑" });
}
async function connectAll() {
  await loaded;
  await sweep();
  const token = (await chrome.storage.local.get("token")).token as string | undefined;
  for (const p of PORTS) void connect(p, token);
}

chrome.alarms.create("connect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => {
  void showUpdate().catch(() => {});
  void connectAll();
});
chrome.runtime.onStartup.addListener(() => void connectAll());
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  void connectAll();
  // The toolbar icon may be hidden after the installation, so the page that asks for the token opens by itself.
  if (reason !== "install") return;
  await loaded;
  if (!(await chrome.storage.local.get("token")).token) await chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") });
});
setInterval(() => void connectAll(), 3000);
void connectAll();

// ---------------------------------------------------------------- messages from the extension pages

async function onUi(m: any) {
  await loaded;
  switch (m.type) {
    case "state": {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return {
        hasToken: !!(await chrome.storage.local.get("token")).token,
        authError: rejected.size > 0 && ![...conns.values()].some((c) => c.ready),
        sessions: [...new Map([...conns.values()].filter((c) => c.ready).map((c) => [c.sid, c])).values()].map((c) => ({ sid: c.sid, label: labelOf(c), outdated: isOlder(c.version, OWN_VERSION) ? "server" : isOlder(OWN_VERSION, c.version!) ? "extension" : null, ...consentOf(c.sid) })),
        always,
        tab: tab?.id !== undefined && /^https?:/.test(tab.url ?? "") ? { id: tab.id, origin: originOf(tab.url), controlled: controlled(tab.id), sid: S.owned[tab.id] ?? S.shared[tab.id] } : null,
      };
    }
    case "token":
      await chrome.storage.local.set({ token: String(m.token).trim() });
      rejected.clear();
      for (const c of conns.values()) c.ws.close();
      await sleep(200);
      await connectAll();
      return sleep(500);
    case "decide":
      return decide(m.sid, m.origin, m.decision);
    case "forget":
      return forget(m.sid, m.origin);
    case "share":
      // Sharing the tab also approves its site for that session.
      S.shared[m.tabId] = m.sid;
      return isAllowed(m.sid, m.origin) ? save() : decide(m.sid, m.origin, "session");
    case "unshare":
      return revoke(m.tabId);
  }
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  // Extension pages only: a site must not be able to approve itself.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return;
  onUi(m).then((r) => reply(r ?? null), (e) => reply({ error: String(e?.message ?? e) }));
  return true;
});
