import { localize, t } from "./i18n";
import { showOrigin } from "./origin";

localize();
const q = new URLSearchParams(location.search);
const site = q.get("origin") ?? "";
showOrigin(document.getElementById("origin")!, site);
document.getElementById("label")!.textContent = t("requestSession", q.get("label") ?? "");
for (const decision of ["session", "always", "deny"])
  document.getElementById(decision)!.onclick = () => chrome.runtime.sendMessage({ type: "decide", sid: q.get("sid"), origin: site, decision });
