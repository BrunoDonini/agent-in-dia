// Functions injected with chrome.scripting into the page's isolated world.
// They are serialized: no imports and no references to outer variables.
// `origin` is the approved site: they stop if the tab has moved elsewhere in the meantime.

export type PageResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function readInteractive(origin: string): PageResult<string> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const g = globalThis as any;
  const st = (g.__agentInDia ??= { n: 0, byRef: new Map<string, WeakRef<Element>>(), refs: new WeakMap<Element, string>() });
  const SEL =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[onclick],' +
    "[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=option],[role=combobox],[role=textbox],h1,h2,h3";
  const clean = (s: string | null | undefined, n = 100) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  // Kept with the refs so that the functions that act on a field apply the same rule.
  const secret = (st.secret = (e: Element) =>
    e.matches("input[type=password]") || /(^|\s)cc-|one-time-code|(current|new)-password/.test(e.getAttribute("autocomplete") ?? ""));
  const name = (e: any): string => {
    const by = e.getAttribute("aria-labelledby");
    const byText = by ? by.split(/\s+/).map((id: string) => e.getRootNode().getElementById?.(id)?.textContent ?? "").join(" ") : "";
    const img = e.querySelector?.("img[alt]")?.getAttribute("alt");
    const own = e.matches("input,select,textarea") ? "" : e.innerText;
    return clean(e.getAttribute("aria-label") || byText || e.labels?.[0]?.innerText || own || e.placeholder || e.title || img || e.name);
  };
  const lines: string[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll<any>("*")) {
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
      const x: string[] = [];
      if (secret(e)) x.push("reserved: the user fills it in");
      else if (e.type === "checkbox" || e.type === "radio") x.push(e.checked ? "checked" : "not checked");
      else if (tag === "select") x.push(`value="${clean(e.selectedOptions[0]?.text)}" options=[${[...e.options].slice(0, 30).map((o: any) => clean(o.text, 40)).join(" | ")}]`);
      else if (tag === "input" || tag === "textarea") x.push(`value="${clean(e.value)}"`);
      if (tag === "a") x.push(`-> ${clean(e.origin === location.origin ? e.pathname + e.search : e.href, 120)}`);
      if (e.disabled || e.getAttribute("aria-disabled") === "true") x.push("disabled");
      if (r.bottom < 0 || r.top > innerHeight) x.push("out of view");
      lines.push(`[${ref}] ${kind} "${name(e)}"${x.length ? " " + x.join(" ") : ""}`);
    }
  };
  walk(document);
  return { ok: true, value: `${clean(document.title, 200)}\n${location.href}\n\n${lines.join("\n") || "(no visible interactive elements)"}` };
}

export function readText(origin: string): PageResult<string> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  return { ok: true, value: `${document.title}\n${location.href}\n\n${document.body?.innerText ?? ""}` };
}

/** Resolves a ref to coordinates, or prepares the field for typing. */
export function target(origin: string, ref: string, action: "click" | "type" | "append"): PageResult<{ x: number; y: number }> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const st = (globalThis as any).__agentInDia;
  const e = st?.byRef.get(ref)?.deref() as any;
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
          /* email, number and date fields do not support selection */
        }
    } else {
      const s = getSelection()!;
      s.selectAllChildren(e);
      if (action === "append") s.collapseToEnd();
    }
    let a: any = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (a !== e && !e.contains(a)) return { ok: false, error: `${ref} does not take focus.` };
    return { ok: true, value: { x: 0, y: 0 } };
  }
  const r = [...e.getClientRects()].find((q: DOMRect) => q.width && q.height) as DOMRect | undefined;
  if (!r) return { ok: false, error: `${ref} is not visible.` };
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  let hit: any = document.elementFromPoint(x, y);
  while (hit?.shadowRoot) {
    const inner = hit.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === hit) break;
    hit = inner;
  }
  // An overlay, such as a cookie banner, would get the click instead of the element.
  const labelled = hit?.closest?.("label")?.control === e;
  if (!hit || !(e.contains(hit) || hit.contains(e) || labelled)) {
    const d = hit ? `<${hit.tagName.toLowerCase()}> "${(hit.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}"` : "nothing";
    return { ok: false, error: `${ref} is covered by ${d}.` };
  }
  return { ok: true, value: { x, y } };
}

/** Text of an editable field. Used only inside the extension, to check the outcome of an interrupted insertion. */
export function fieldText(origin: string, ref: string): PageResult<string> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const e = (globalThis as any).__agentInDia?.byRef.get(ref)?.deref() as any;
  if (!e?.isConnected) return { ok: false, error: `${ref} no longer exists: read the page again with page_read.` };
  return { ok: true, value: e.value ?? e.innerText };
}

export function selectOption(origin: string, ref: string, option: string): PageResult<string> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  const st = (globalThis as any).__agentInDia;
  const e = st?.byRef.get(ref)?.deref() as HTMLSelectElement | undefined;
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

export function scrollPage(origin: string, px: number): PageResult<{ y: number; max: number }> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  scrollBy({ top: px, behavior: "instant" });
  return { ok: true, value: { y: Math.round(scrollY), max: Math.max(0, document.documentElement.scrollHeight - innerHeight) } };
}

export function hasText(origin: string, t: string): PageResult<boolean> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  return { ok: true, value: (document.body?.innerText ?? "").includes(t) };
}

export function viewport(origin: string): PageResult<{ x: number; y: number; w: number; h: number; dpr: number }> {
  if (location.origin !== origin) return { ok: false, error: "The page changed during the operation." };
  return { ok: true, value: { x: scrollX, y: scrollY, w: innerWidth, h: innerHeight, dpr: devicePixelRatio } };
}

/** Resolves only if the page is really producing frames. */
export function nextFrame(): Promise<boolean> {
  return new Promise((r) => requestAnimationFrame(() => r(true)));
}

/** Removes the frames that other extensions added to the page, together with the shadow host that holds them. */
export function removeForeignFrames(): void {
  const own = chrome.runtime.getURL("");
  const walk = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll<HTMLElement>("*")) {
      if (e instanceof HTMLIFrameElement && e.src.startsWith("chrome-extension:") && !e.src.startsWith(own)) (root instanceof ShadowRoot ? root.host : e).remove();
      const shadow = e instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(e) : null;
      if (shadow) walk(shadow);
    }
  };
  walk(document);
}
