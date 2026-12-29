// Behaves like a password manager: focusing a field, but not a button, opens a frame of this extension inside the page.
// Fields marked data-overlay="input" open it while text is being inserted instead.
let host;
function open() {
  host?.remove();
  host = document.createElement("div");
  host.id = "overlay";
  const frame = document.createElement("iframe");
  frame.src = chrome.runtime.getURL("frame.html");
  host.attachShadow({ mode: "closed" }).append(frame);
  document.body.append(host);
}
document.addEventListener("focusin", (e) => {
  if (e.target.matches("input:not([data-overlay=input])")) open();
});
document.addEventListener("input", (e) => {
  if (e.target.dataset.overlay !== "input") return;
  open();
  // Keeps the insertion pending until the browser has detached the debugger.
  const end = Date.now() + 500;
  while (Date.now() < end);
});
