import { localize, t } from "./i18n";
import { showOrigin } from "./origin";

localize();
const app = document.getElementById("app")!;
const status = document.getElementById("status")!;
const send = (m: object) => chrome.runtime.sendMessage(m);
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(text: string, run: () => unknown, cls = "", label = "") {
  const b = el("button", text, cls);
  if (label) b.title = b.ariaLabel = label;
  b.onclick = async () => {
    b.disabled = true;
    await run();
    await render();
  };
  return b;
}
/** The user may have the wrong token on the clipboard, so an existing one is replaced only on request. */
function tokenForm(replaces: boolean) {
  const f = el("form", "", "card");
  const i = el("input");
  i.type = "password";
  i.id = "token";
  i.placeholder = t("token");
  i.setAttribute("aria-label", t("token"));
  const b = el("button", t(replaces ? "tokenReplace" : "tokenSave"), "main");
  f.append(el("p", t("tokenHint")), i, b);
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (!i.value.trim()) return;
    b.disabled = true;
    await send({ type: "token", token: i.value });
    // Connecting can take a few seconds.
    for (let n = 0; n < 10; n++) {
      const s = await send({ type: "state" });
      if (s.authError || s.sessions.length) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    await render();
  };
  i.oninput = () => {
    if (!replaces && /^[0-9a-f]{64}$/.test(i.value.trim())) f.requestSubmit();
  };
  return f;
}
interface Session {
  sid: string;
  label: string;
  outdated: "server" | "extension" | null;
  allowed: string[];
  denied: string[];
}
/** The port is there only to tell apart two sessions of the same project, so it stays in the background. */
function sessionName(label: string) {
  const [, name, port] = /^(.*?)(?: \((port \d+)\))?$/.exec(label)!;
  return [el("span", name, "name"), ...(port ? [el("span", port, "port")] : [])];
}
function site(origin: string, sid?: string, denied = false) {
  const r = el("div", "", "row");
  r.append(showOrigin(el("span", "", "origin"), origin));
  if (denied) r.append(el("span", t("denied"), "tag"));
  r.append(button("×", () => send({ type: "forget", sid, origin }), "x", t("remove", origin)));
  return r;
}
function currentTab({ id: tabId, origin, controlled, sid }: { id: number; origin: string; controlled: boolean; sid?: string }, sessions: Session[]) {
  const c = el("section", "", "card");
  c.append(el("h2", t("thisTab")), showOrigin(el("div", "", "origin"), origin));
  if (controlled) {
    const user = sessions.find((s) => s.sid === sid);
    if (user) c.append(el("p", t("usedBy", user.label), "hint"));
    c.append(button(t("takeBack"), () => send({ type: "unshare", tabId }), "wide"));
    return c;
  }
  const share = (s: Session) => () => send({ type: "share", tabId, sid: s.sid, origin });
  const [only] = sessions;
  if (only && sessions.length === 1) c.append(button(t("shareWith", only.label), share(only), "main wide"));
  else {
    c.append(el("p", t("sharePick"), "hint"));
    for (const s of sessions) {
      const b = button("", share(s), "pick", t("shareWith", s.label));
      b.append(...sessionName(s.label));
      c.append(b);
    }
  }
  return c;
}
/** After an update these pages are already new, while the background still runs the old code: only reloading makes sense. */
function updateCard() {
  const c = el("section", "", "card");
  c.append(el("h2", t("updateReady")), el("p", t("updateText")), button(t("updateReload"), () => chrome.runtime.reload(), "main wide"));
  return c;
}
async function render() {
  const { version } = await (await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" })).json();
  if (version !== chrome.runtime.getManifest().version) return app.replaceChildren(updateCard());
  const s = await send({ type: "state" });
  const sessions = s.sessions as Session[];
  const paired = s.hasToken && !s.authError;
  status.className = `status ${s.authError ? "off" : sessions.length ? "on" : ""}`;
  status.textContent = t(sessions.length ? "connected" : "notConnected");
  app.replaceChildren();
  if (s.authError) app.append(el("p", t("tokenWrong"), "bad"));
  if (!paired) app.append(tokenForm(s.hasToken));
  else if (!sessions.length) app.append(el("p", t("waiting"), "mut"));
  if (s.tab && (s.tab.controlled || sessions.length)) app.append(currentTab(s.tab, sessions));
  if (sessions.some((q) => q.outdated === "extension")) app.append(el("p", t("extensionOld"), "note"));
  for (const { label } of sessions.filter((q) => q.outdated === "server")) app.append(el("p", t("serverOld", label), "note"));
  for (const { sid, label, allowed, denied } of sessions) {
    const h = el("h2", "", "group");
    h.append(...sessionName(label));
    app.append(h, ...allowed.map((o) => site(o, sid)), ...denied.map((o) => site(o, sid, true)));
    if (!allowed.length && !denied.length) app.append(el("p", t("noSites"), "none"));
  }
  if (s.always.length) app.append(el("h2", t("alwaysAllowed")), ...(s.always as string[]).map((o) => site(o)));
  const f = el("footer");
  f.append(button(t("diagnostics"), () => chrome.tabs.create({ url: chrome.runtime.getURL("diag.html") })));
  if (paired) f.append(button(t("tokenChange"), async () => { await chrome.storage.local.remove("token"); }));
  app.append(f);
  document.getElementById("token")?.focus();
}
void render();
