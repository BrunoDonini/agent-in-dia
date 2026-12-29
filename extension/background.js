// src/protocol.ts
var PORTS = [17861, 17862, 17863, 17864, 17865];
var serverProof = (port, extNonce, srvNonce) => `server:${port}:${extNonce}:${srvNonce}`;
var clientProof = (port, extNonce, srvNonce) => `client:${port}:${srvNonce}:${extNonce}`;
function isOlder(a, b) {
  const parts = (v) => [0, 1, 2].map((i2) => Number(v.split(".")[i2] ?? 0));
  const [x, y] = [parts(a ?? "0"), parts(b)];
  const i = [0, 1, 2].find((n) => x[n] !== y[n]);
  return i !== void 0 && x[i] < y[i];
}

// src/page.ts
function readInteractive(origin) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const g = globalThis;
  const st = g.__agentInDia ??= { n: 0, byRef: /* @__PURE__ */ new Map(), refs: /* @__PURE__ */ new WeakMap() };
  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[onclick],[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option],[role=combobox],[role=textbox],h1,h2,h3';
  const clean = (s, n = 100) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const secret = st.secret = (e) => e.matches("input[type=password]") || /(^|\s)cc-|one-time-code|(current|new)-password/.test(e.getAttribute("autocomplete") ?? "");
  const name = (e) => {
    const by = e.getAttribute("aria-labelledby");
    const byText = by ? by.split(/\s+/).map((id) => e.getRootNode().getElementById?.(id)?.textContent ?? "").join(" ") : "";
    const img = e.querySelector?.("img[alt]")?.getAttribute("alt");
    const own = e.matches("input,select,textarea") ? "" : e.innerText;
    return clean(e.getAttribute("aria-label") || byText || e.labels?.[0]?.innerText || own || e.placeholder || e.title || img || e.name);
  };
  const lines = [];
  const walk = (root) => {
    for (const e of root.querySelectorAll("*")) {
      if (e.shadowRoot) walk(e.shadowRoot);
      if (!e.matches(SEL)) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      if (/^H[1-3]$/.test(e.tagName)) {
        lines.push(`${"#".repeat(+e.tagName[1])} ${name(e)}`);
        continue;
      }
      let ref = st.refs.get(e);
      if (!ref) {
        ref = `e${++st.n}`;
        st.refs.set(e, ref);
        st.byRef.set(ref, new WeakRef(e));
      }
      const tag = e.tagName.toLowerCase();
      const kind = e.getAttribute("role") ?? (tag === "a" ? "link" : tag === "input" ? `input:${e.type}` : tag);
      const x = [];
      if (secret(e)) x.push("reserved: the user fills it in");
      else if (e.type === "checkbox" || e.type === "radio") x.push(e.checked ? "checked" : "not checked");
      else if (tag === "select") x.push(`value="${clean(e.selectedOptions[0]?.text)}" options=[${[...e.options].slice(0, 30).map((o) => clean(o.text, 40)).join(" | ")}]`);
      else if (tag === "input" || tag === "textarea") x.push(`value="${clean(e.value)}"`);
      if (tag === "a") x.push(`-> ${clean(e.origin === location.origin ? e.pathname + e.search : e.href, 120)}`);
      if (e.disabled || e.getAttribute("aria-disabled") === "true") x.push("disabled");
      if (r.bottom < 0 || r.top > innerHeight) x.push("out of view");
      lines.push(`[${ref}] ${kind} "${name(e)}"${x.length ? " " + x.join(" ") : ""}`);
    }
  };
  walk(document);
  return { ok: true, value: `${clean(document.title, 200)}
${location.href}

${lines.join("\n") || "(no visible interactive elements)"}` };
}
function readText(origin) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  return { ok: true, value: `${document.title}
${location.href}

${document.body?.innerText ?? ""}` };
}
function target(origin, ref, action) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const st = globalThis.__agentInDia;
  const e = st?.byRef.get(ref)?.deref();
  if (!e?.isConnected) return { ok: false, error: `${ref} no longer exists: read the page again with page_read.` };
  if (e.disabled) return { ok: false, error: `${ref} is disabled.` };
  e.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  if (action !== "click") {
    if (st.secret(e)) return { ok: false, error: `${ref} is a reserved field: the user must fill it in.` };
    const field = e.matches("textarea,input:not([type=checkbox],[type=radio],[type=file],[type=button],[type=submit],[type=range],[type=color])");
    if (!field && !e.isContentEditable) return { ok: false, error: `${ref} is not a text field.` };
    if (e.readOnly) return { ok: false, error: `${ref} is read-only.` };
    e.focus();
    if (field) {
      if (action === "type") e.select();
      else
        try {
          e.setSelectionRange(e.value.length, e.value.length);
        } catch {
        }
    } else {
      const s = getSelection();
      s.selectAllChildren(e);
      if (action === "append") s.collapseToEnd();
    }
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (a !== e && !e.contains(a)) return { ok: false, error: `${ref} does not take focus.` };
    return { ok: true, value: { x: 0, y: 0 } };
  }
  const r = [...e.getClientRects()].find((q) => q.width && q.height);
  if (!r) return { ok: false, error: `${ref} is not visible.` };
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  let hit = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  const labelled = hit?.closest?.("label")?.control === e;
  if (!hit || !(e.contains(hit) || hit.contains(e) || labelled)) {
    const d = hit ? `<${hit.tagName.toLowerCase()}> "${(hit.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}"` : "nothing";
    return { ok: false, error: `${ref} is covered by ${d}.` };
  }
  return { ok: true, value: { x, y } };
}
function fieldText(origin, ref) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const e = globalThis.__agentInDia?.byRef.get(ref)?.deref();
  if (!e?.isConnected) return { ok: false, error: `${ref} no longer exists: read the page again with page_read.` };
  return { ok: true, value: e.value ?? e.innerText };
}
function selectOption(origin, ref, option) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const st = globalThis.__agentInDia;
  const e = st?.byRef.get(ref)?.deref();
  if (!e?.isConnected) return { ok: false, error: `${ref} no longer exists: read the page again with page_read.` };
  if (e.tagName !== "SELECT") return { ok: false, error: `${ref} is not a <select>.` };
  if (st.secret(e)) return { ok: false, error: `${ref} is a reserved field: the user must fill it in.` };
  const o = [...e.options].find((q) => q.text.trim() === option.trim() || q.value === option);
  if (!o || o.disabled || e.disabled) return { ok: false, error: `Option "${option}" is not available.` };
  e.value = o.value;
  e.dispatchEvent(new Event("input", { bubbles: true }));
  e.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, value: o.text.trim() };
}
function scrollPage(origin, px) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  scrollBy({ top: px, behavior: "instant" });
  return { ok: true, value: { y: Math.round(scrollY), max: Math.max(0, document.documentElement.scrollHeight - innerHeight) } };
}
function hasText(origin, t) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  return { ok: true, value: (document.body?.innerText ?? "").includes(t) };
}
function viewport(origin) {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  return { ok: true, value: { x: scrollX, y: scrollY, w: innerWidth, h: innerHeight, dpr: devicePixelRatio } };
}
function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => r(true)));
}
function removeForeignFrames() {
  const own = chrome.runtime.getURL("");
  const walk = (root) => {
    for (const e of root.querySelectorAll("*")) {
      if (e instanceof HTMLIFrameElement && e.src.startsWith("chrome-extension:") && !e.src.startsWith(own)) (root instanceof ShadowRoot ? root.host : e).remove();
      const shadow = e instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(e) : null;
      if (shadow) walk(shadow);
    }
  };
  walk(document);
}

// src/background.ts
var S = { owned: {}, shared: {}, consents: {}, gone: {} };
var always = [];
var loaded = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  Object.assign(S, (await chrome.storage.session.get("state")).state ?? {});
  always = (await chrome.storage.local.get("always")).always ?? [];
})();
var save = () => chrome.storage.session.set({ state: S });
var consentOf = (sid) => S.consents[sid] ??= { allowed: [], denied: [] };
function within(name, p, ms = 1e4) {
  let t;
  return Promise.race([
    p.catch((e) => {
      throw new Error(`${name}: ${e?.message ?? e}`);
    }),
    new Promise((_, rej) => t = setTimeout(() => rej(new Error(`${name}: no response from the browser within ${ms / 1e3} s`)), ms))
  ]).finally(() => clearTimeout(t));
}
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var asks = /* @__PURE__ */ new Map();
function originOf(url) {
  let u;
  try {
    u = new URL(url ?? "");
  } catch {
    throw new Error("Invalid URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(`Only http and https pages are allowed, not ${u.protocol}`);
  return u.origin;
}
function isAllowed(sid, origin) {
  const { allowed, denied } = consentOf(sid);
  return !denied.includes(origin) && (always.includes(origin) || allowed.includes(origin));
}
var askKey = (sid, origin) => `${sid} ${origin}`;
var asked = [];
async function authorize(origin, c) {
  const { sid, label } = c;
  if (isAllowed(sid, origin)) return;
  if (consentOf(sid).denied.includes(origin)) throw new Error(`The user denied access to ${origin}. They can change this from the Agent in Dia popup.`);
  const id = askKey(sid, origin);
  let ask = asks.get(id);
  if (!ask) {
    let resolve;
    const promise = new Promise((r) => resolve = r);
    ask = { promise, resolve };
    asks.set(id, ask);
    const q = new URLSearchParams({ sid, origin, label });
    const [prev] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
    const tab = await within("tabs.create", chrome.tabs.create({ url: chrome.runtime.getURL(`approve.html?${q}`), active: true })).catch((e) => {
      asks.delete(id);
      throw e;
    });
    void chrome.windows.update(tab.windowId, { focused: true }).catch(() => {
    });
    asked.push(c);
    c.asking();
    void promise.finally(async () => {
      asks.delete(id);
      const back = tab.id !== void 0 && !!(await chrome.tabs.get(tab.id).catch(() => null))?.active;
      if (prev?.id !== void 0) await chrome.tabs.update(prev.id, { active: true }).catch(() => {
      });
      if (tab.id !== void 0) await chrome.tabs.remove(tab.id).catch(() => {
      });
      if (asks.size) return;
      for (const a of asked) a.answered(back);
      asked = [];
    });
  }
  const d = await Promise.race([ask.promise, sleep(9e4).then(() => null)]);
  if (d === null) {
    ask.resolve("deny");
    throw new Error(`The access request for ${origin} was not answered. Tell the user before trying again.`);
  }
  if (d === "deny") throw new Error(`The user denied access to ${origin}.`);
}
var without = (list, origin) => list.filter((o) => o !== origin);
async function decide(sid, origin, d) {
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
async function forget(sid, origin) {
  if (sid === void 0) always = without(always, origin);
  else {
    const c = consentOf(sid);
    c.allowed = without(c.allowed, origin);
    c.denied = without(c.denied, origin);
  }
  await Promise.all([save(), chrome.storage.local.set({ always })]);
}
var attached = /* @__PURE__ */ new Set();
var controlled = (tabId) => tabId in S.owned || tabId in S.shared;
var usableBy = (sid, tabId) => S.owned[tabId] === sid || S.shared[tabId] === sid;
var logs = /* @__PURE__ */ new Map();
function logOf(tabId) {
  let l = logs.get(tabId);
  if (!l) logs.set(tabId, l = { entries: [], contexts: /* @__PURE__ */ new Map(), last: 0, replayed: 0 });
  return l;
}
function addLog(l, origin, line) {
  l.entries.push({ origin, line: line.slice(0, 2e3) });
  if (l.entries.length > 500) l.entries.shift();
}
function originOrNone(url) {
  try {
    return originOf(url);
  } catch {
    return "";
  }
}
var Interrupted = class extends Error {
};
var command = (tabId, method, params = {}) => within(`debugger ${method}`, chrome.debugger.sendCommand({ tabId }, method, params)).catch((e) => {
  if (!e.message.includes("Detached while handling command")) throw e;
  throw new Interrupted(`${method} was interrupted. The action may have run: check the page before trying again.`);
});
async function openDebugger(tabId) {
  if (attached.has(tabId)) return;
  if (!controlled(tabId)) throw new Error(`Tab ${tabId} is no longer available: the user took it back.`);
  try {
    await within("debugger.attach", chrome.debugger.attach({ tabId }, "1.3"));
  } catch (e) {
    const { message } = e;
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
async function detach(tabId) {
  if (attached.delete(tabId)) await chrome.debugger.detach({ tabId }).catch(() => {
  });
}
var REFUSED = /URL of different extension|Debugger is not attached/;
async function unblocked(tabId, run) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (attempt === 5 || !REFUSED.test(e.message)) throw e;
      await within("scripting.executeScript", chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: removeForeignFrames }));
      await sleep(100);
    }
  }
}
var attach = (tabId) => unblocked(tabId, () => openDebugger(tabId));
async function wake(tabId) {
  await command(tabId, "Page.setWebLifecycleState", { state: "active" });
  await command(tabId, "Emulation.setFocusEmulationEnabled", { enabled: true });
}
var cdp = (tabId, method, params = {}) => unblocked(tabId, async () => {
  if (!attached.has(tabId)) {
    await openDebugger(tabId);
    if (!(await within("tabs.get", chrome.tabs.get(tabId))).active) await wake(tabId);
  }
  return command(tabId, method, params);
});
chrome.debugger.onEvent.addListener((src, method, p) => {
  const id = src.tabId;
  if (id === void 0 || !attached.has(id)) return;
  const l = logOf(id);
  const record = (contextId, line) => {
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
      record(p.executionContextId, `[${p.type}] ${p.args.map((a) => a.value ?? a.description ?? a.type).join(" ")}`);
      break;
    case "Runtime.exceptionThrown":
      record(p.exceptionDetails.executionContextId, `[exception] ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`);
      break;
    case "Page.javascriptDialogOpening":
      addLog(l, originOrNone(p.url), `[dialog dismissed] ${p.type}: ${p.message}`);
      void cdp(id, "Page.handleJavaScriptDialog", { accept: p.type === "alert" }).catch(() => {
      });
  }
});
chrome.debugger.onDetach.addListener((src, reason) => {
  if (src.tabId === void 0) return;
  attached.delete(src.tabId);
  if (reason === "canceled_by_user") void revoke(src.tabId);
});
async function revoke(tabId) {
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
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => {
  void loaded.then(() => {
    const sid = S.owned[d.sourceTabId];
    if (!sid) return;
    S.owned[d.tabId] = sid;
    return save();
  });
});
var activeIn = async (windowId) => (await within("tabs.query", chrome.tabs.query({ active: true, windowId })))[0]?.id;
async function awake(tabId) {
  if ((await within("tabs.get", chrome.tabs.get(tabId))).active) return;
  try {
    await unblocked(tabId, async () => {
      await openDebugger(tabId);
      await wake(tabId);
    });
    await within("frame", chrome.scripting.executeScript({ target: { tabId }, func: nextFrame }), 1500);
  } catch {
    await within("tabs.update", chrome.tabs.update(tabId, { active: true }));
  }
}
async function quietly(tabId, run) {
  const { windowId } = await within("tabs.get", chrome.tabs.get(tabId));
  const before = await activeIn(windowId);
  const r = await run();
  const now = await activeIn(windowId);
  if (before !== void 0 && before !== tabId && now !== before && now !== void 0 && now in S.owned)
    await within("tabs.update", chrome.tabs.update(before, { active: true })).catch(() => {
    });
  return r;
}
async function access(tabId, c) {
  if (!usableBy(c.sid, tabId)) throw new Error(`Tab ${tabId} does not belong to this session. Use tabs_list.`);
  const origin = originOf((await within("tabs.get", chrome.tabs.get(tabId))).url);
  await authorize(origin, c);
  await awake(tabId);
  if (originOf((await within("tabs.get", chrome.tabs.get(tabId))).url) !== origin) throw new Error("The tab moved to another site: try again.");
  return { id: tabId, origin };
}
async function inject(t, func, ...args) {
  const [r] = await within("scripting.executeScript", chrome.scripting.executeScript({ target: { tabId: t.id }, func, args: [t.origin, ...args] }));
  const v = r?.result;
  if (!v) throw new Error("The page did not respond.");
  if (!v.ok) throw new Error(v.error);
  return v.value;
}
async function settled(tabId, ms = 15e3) {
  const end = Date.now() + ms;
  await sleep(250);
  let t = await within("tabs.get", chrome.tabs.get(tabId));
  while (t.status !== "complete" && Date.now() < end) {
    await sleep(150);
    t = await within("tabs.get", chrome.tabs.get(tabId));
  }
  return t;
}
function describe(t, sid) {
  const origin = originOrNone(t.url);
  return isAllowed(sid, origin) ? { tabId: t.id, url: t.url, title: t.title } : { tabId: t.id, origin, note: "site not approved yet" };
}
async function summary(tabId, { sid }, extra = {}) {
  const t = await settled(tabId, 8e3);
  return { ...describe(t, sid), loaded: t.status === "complete", ...extra };
}
var KEYS = {
  Enter: ["Enter", 13, "\r"],
  Tab: ["Tab", 9],
  Escape: ["Escape", 27],
  Backspace: ["Backspace", 8],
  Delete: ["Delete", 46],
  Space: ["Space", 32, " "],
  ArrowUp: ["ArrowUp", 38],
  ArrowDown: ["ArrowDown", 40],
  ArrowLeft: ["ArrowLeft", 37],
  ArrowRight: ["ArrowRight", 39],
  Home: ["Home", 36],
  End: ["End", 35],
  PageUp: ["PageUp", 33],
  PageDown: ["PageDown", 34]
};
async function key(tabId, name) {
  const k = KEYS[name];
  if (!k) throw new Error(`Unsupported key: ${name}. Allowed: ${Object.keys(KEYS).join(", ")}.`);
  const [code, vk, text] = k;
  const base = { key: name === "Space" ? " " : name, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await cdp(tabId, "Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...text ? { text } : {} });
  await cdp(tabId, "Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
var tools = {
  async tabs_list(_, c) {
    const out = [];
    for (const t of await within("tabs.query", chrome.tabs.query({}))) {
      if (t.id === void 0 || !usableBy(c.sid, t.id)) continue;
      out.push({ ...describe(t, c.sid), shared: t.id in S.shared });
    }
    return out;
  },
  async tab_open({ url }, c) {
    await authorize(originOf(url), c);
    const t = await within("tabs.create", chrome.tabs.create({ url: "about:blank", active: false }));
    if (t.id === void 0) throw new Error("tabs.create: the browser returned no tab ID.");
    S.owned[t.id] = c.sid;
    await save();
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
    const s = mode === "text" ? await inject(t, readText) : await inject(t, readInteractive);
    const end = offset + 25e3;
    return s.slice(offset, end) + (s.length > end ? `
[... continues: offset=${end}, total ${s.length}]` : "");
  },
  async click({ tabId, ref }, c) {
    const t = await access(tabId, c);
    await attach(t.id);
    const { x, y } = await inject(t, target, ref, "click");
    const m = { x, y, button: "left", clickCount: 1 };
    return quietly(t.id, async () => {
      await cdp(t.id, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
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
    await inject(t, target, ref, replace ? "type" : "append");
    if (text) {
      const before = replace ? "" : await inject(t, fieldText, ref);
      await cdp(t.id, "Input.insertText", { text }).catch(async (e) => {
        if (!(e instanceof Interrupted)) throw e;
        await sleep(100);
        if (await inject(t, fieldText, ref).catch(() => null) !== before + text) throw e;
      });
    } else if (replace) await key(t.id, "Backspace");
    return quietly(t.id, async () => {
      if (submit) await key(t.id, "Enter");
      return summary(t.id, c);
    });
  },
  async select_option({ tabId, ref, option }, c) {
    const t = await access(tabId, c);
    return summary(tabId, c, { selected: await inject(t, selectOption, ref, option) });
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
    return inject(await access(tabId, c), scrollPage, pixels);
  },
  async wait_for({ tabId, text, timeoutMs }, c) {
    const end = Date.now() + timeoutMs;
    const t = await access(tabId, c);
    do {
      if (await inject(t, hasText, text)) return { found: true };
      await sleep(250);
    } while (Date.now() < end);
    return { found: false };
  },
  async screenshot({ tabId }, c) {
    const t = await access(tabId, c);
    await attach(t.id);
    const v = await inject(t, viewport);
    const r = await cdp(t.id, "Page.captureScreenshot", { format: "jpeg", quality: 75, clip: { x: v.x, y: v.y, width: v.w, height: v.h, scale: 1 / v.dpr } });
    await inject(t, viewport);
    return r.data;
  },
  async console_logs({ tabId, contains, limit }, c) {
    const t = await access(tabId, c);
    const fresh = !attached.has(t.id);
    await attach(t.id);
    const l = logOf(t.id).entries.filter((e) => e.origin === t.origin && (!contains || e.line.includes(contains))).slice(-limit).map((e) => e.line);
    return l.join("\n") || (fresh ? "(recording started now: reload the page to see its first messages)" : "(no messages)");
  }
};
var conns = /* @__PURE__ */ new Map();
var portsOf = (sid) => [...conns].filter(([, c]) => c.ready && c.sid === sid).map(([port]) => port);
function labelOf({ sid, label }) {
  const ports = portsOf(sid);
  return ports.length === 1 ? `${label} (port ${ports[0]})` : label;
}
var started = Date.now();
async function sweep() {
  const now = Date.now();
  let changed = false;
  for (const sid of /* @__PURE__ */ new Set([...Object.values(S.owned), ...Object.values(S.shared), ...Object.keys(S.consents), ...Object.keys(S.gone)])) {
    const since = S.gone[sid];
    if (portsOf(sid).length) {
      if (since === void 0) continue;
      delete S.gone[sid];
    } else if (since === void 0) S.gone[sid] = now;
    else if (now - since < 6e4 || now - started < 5e3) continue;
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
var rejected = /* @__PURE__ */ new Set();
var hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hmac(token, msg) {
  const e = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", e.encode(token), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, e.encode(msg)));
}
var probing = /* @__PURE__ */ new Set();
async function listening(port) {
  const r = await fetch(`http://127.0.0.1:${port}/`, { cache: "no-store", credentials: "omit", redirect: "manual", signal: AbortSignal.timeout(2e3) }).catch(() => null);
  return r?.status === 426;
}
var shown = 0;
async function showPairing() {
  if (Date.now() - shown < 3e4) return;
  shown = Date.now();
  const url = chrome.runtime.getURL("popup.html");
  const [open] = await chrome.tabs.query({ url });
  const tab = open?.id !== void 0 ? await chrome.tabs.update(open.id, { active: true }) : await chrome.tabs.create({ url });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true });
}
var OWN_VERSION = chrome.runtime.getManifest().version;
async function connect(port, token) {
  if (conns.has(port) || probing.has(port)) return;
  probing.add(port);
  const found = await listening(port).finally(() => probing.delete(port));
  if (!found) return void rejected.delete(port);
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const conn = { ws, sid: "", label: "", ready: false };
  conns.set(port, conn);
  const send = (m) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  let sid = "";
  ws.onopen = () => send({ t: "hello", nonce, ...token ? {} : { unpaired: true } });
  ws.onclose = () => {
    conns.delete(port);
    if (sid && !portsOf(sid).length) {
      for (const id of attached) if (usableBy(sid, id)) void detach(id);
    }
  };
  ws.onmessage = async (ev) => {
    const m = JSON.parse(ev.data);
    if (!token) {
      if (m.t === "pair") void showPairing();
      return ws.close();
    }
    if (m.t === "challenge" && !sid) {
      if (m.mac !== await hmac(token, serverProof(port, nonce, m.nonce))) {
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
        const f = Object.hasOwn(tools, m.tool) ? tools[m.tool] : void 0;
        if (!f) throw new Error(`Unknown tool: ${m.tool}`);
        const c = { sid, label: labelOf(conn), asking: () => send({ t: "asking" }), answered: (back) => send({ t: "answered", back }) };
        send({ t: "res", id: m.id, ok: true, result: await f(m.args, c) });
      } catch (e) {
        send({ t: "res", id: m.id, ok: false, error: e.message });
      }
    }
  };
}
async function showUpdate() {
  const { version } = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" }).then((r) => r.json());
  await chrome.action.setBadgeText({ text: version === OWN_VERSION ? "" : "\u2191" });
}
async function connectAll() {
  await loaded;
  await sweep();
  const token = (await chrome.storage.local.get("token")).token;
  for (const p of PORTS) void connect(p, token);
}
chrome.alarms.create("connect", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener(() => {
  void showUpdate().catch(() => {
  });
  void connectAll();
});
chrome.runtime.onStartup.addListener(() => void connectAll());
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  void connectAll();
  if (reason !== "install") return;
  await loaded;
  if (!(await chrome.storage.local.get("token")).token) await chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") });
});
setInterval(() => void connectAll(), 3e3);
void connectAll();
async function onUi(m) {
  await loaded;
  switch (m.type) {
    case "state": {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return {
        hasToken: !!(await chrome.storage.local.get("token")).token,
        authError: rejected.size > 0 && ![...conns.values()].some((c) => c.ready),
        sessions: [...new Map([...conns.values()].filter((c) => c.ready).map((c) => [c.sid, c])).values()].map((c) => ({ sid: c.sid, label: labelOf(c), outdated: isOlder(c.version, OWN_VERSION) ? "server" : isOlder(OWN_VERSION, c.version) ? "extension" : null, ...consentOf(c.sid) })),
        always,
        tab: tab?.id !== void 0 && /^https?:/.test(tab.url ?? "") ? { id: tab.id, origin: originOf(tab.url), controlled: controlled(tab.id), sid: S.owned[tab.id] ?? S.shared[tab.id] } : null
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
      S.shared[m.tabId] = m.sid;
      return isAllowed(m.sid, m.origin) ? save() : decide(m.sid, m.origin, "session");
    case "unshare":
      return revoke(m.tabId);
  }
}
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return;
  onUi(m).then((r) => reply(r ?? null), (e) => reply({ error: String(e?.message ?? e) }));
  return true;
});
