/** Shows an origin with the scheme dimmed but always present: http and https are approved separately. */
export function showOrigin<T extends HTMLElement>(e: T, origin: string): T {
  const cut = origin.indexOf("://") + 3;
  const s = document.createElement("span");
  s.textContent = origin.slice(0, cut);
  e.replaceChildren(s, origin.slice(cut));
  return e;
}
