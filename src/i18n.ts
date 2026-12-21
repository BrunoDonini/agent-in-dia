import type messages from "../extension/_locales/en/messages.json";

export const t = (key: keyof typeof messages, ...values: string[]) => chrome.i18n.getMessage(key, values);

/** Fills the elements marked with data-i18n. */
export function localize() {
  document.documentElement.lang = t("locale");
  for (const e of document.querySelectorAll<HTMLElement>("[data-i18n]")) e.textContent = t(e.dataset.i18n as keyof typeof messages);
}
