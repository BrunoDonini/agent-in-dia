// src/i18n.ts
var t = (key, ...values) => chrome.i18n.getMessage(key, values);
function localize() {
  document.documentElement.lang = t("locale");
  for (const e of document.querySelectorAll("[data-i18n]")) e.textContent = t(e.dataset.i18n);
}

// src/origin.ts
function showOrigin(e, origin) {
  const cut = origin.indexOf("://") + 3;
  const s = document.createElement("span");
  s.textContent = origin.slice(0, cut);
  e.replaceChildren(s, origin.slice(cut));
  return e;
}

// src/approve.ts
localize();
var q = new URLSearchParams(location.search);
var site = q.get("origin") ?? "";
showOrigin(document.getElementById("origin"), site);
document.getElementById("label").textContent = t("requestSession", q.get("label") ?? "");
for (const decision of ["session", "always", "deny"])
  document.getElementById(decision).onclick = () => chrome.runtime.sendMessage({ type: "decide", sid: q.get("sid"), origin: site, decision });
