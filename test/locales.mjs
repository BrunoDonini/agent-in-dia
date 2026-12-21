// Interface in every language: CHROMIUM=/path/to/chromium npm run test:locales
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const EXT = resolve("extension");
const URL = "chrome-extension://onogfjecbejkeccmflpmpdnhapbppfkp";
const locales = readdirSync(join(EXT, "_locales"));
const messages = Object.fromEntries(locales.map((l) => [l, JSON.parse(readFileSync(join(EXT, "_locales", l, "messages.json")))]));
const values = (s) => (s.match(/\$\d/g) ?? []).sort();

for (const [l, m] of Object.entries(messages)) {
  assert.deepEqual(Object.keys(m), Object.keys(messages.en), `${l}: keys differ from en`);
  for (const [k, { message }] of Object.entries(m)) {
    assert.ok(message, `${l}: ${k} is empty`);
    assert.deepEqual(values(message), values(messages.en[k].message), `${l}: ${k} has different values`);
  }
}
// The browser shows at most 132 characters of the description.
const [, description] = /^__MSG_(\w+)__$/.exec(JSON.parse(readFileSync(join(EXT, "manifest.json"))).description) ?? [];
for (const [l, m] of Object.entries(messages)) assert.ok(m[description]?.message.length <= 132, `${l}: description missing or too long`);
const html = readdirSync(EXT).filter((f) => f.endsWith(".html")).map((f) => readFileSync(join(EXT, f), "utf8")).join("");
for (const [, k] of html.matchAll(/data-i18n="(\w+)"/g)) assert.ok(messages.en[k], `unknown message ${k}`);
console.log(`ok ${locales.join(", ")}: same messages and values`);

// On macOS --lang is ignored and the language is a user default. Chromium takes its value for a page to open and
// headless mode accepts only one, so it replaces about:blank.
const launcher = (l) => {
  if (process.platform !== "darwin") return process.env.CHROMIUM;
  const file = join(mkdtempSync(join(tmpdir(), "launcher-")), "chromium");
  writeFileSync(file, `#!/bin/sh\nfor a; do shift; [ "$a" = about:blank ] || set -- "$@" "$a"; done\nexec "$CHROMIUM" "$@" -AppleLanguages "(${l})"\n`, { mode: 0o700 });
  return file;
};
for (const l of [...locales, "fr"]) {
  const m = messages[l] ?? messages.en;
  const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "profile-")), {
    executablePath: launcher(l),
    headless: false,
    env: { ...process.env, LANGUAGE: l },
    args: ["--headless=new", "--no-sandbox", `--lang=${l}`, `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  try {
    const p = await ctx.newPage();
    const shows = async (page, keys) => {
      await p.goto(`${URL}/${page}`);
      await p.waitForSelector("button");
      if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${l}-${page.split(".")[0]}.png`) });
      const text = await p.evaluate(() => document.title + document.body.innerText);
      for (const k of keys) assert.ok(text.includes(m[k].message.replace("$1", "demo")), `${l}: ${k} missing from ${page}`);
      assert.equal(await p.evaluate(() => document.documentElement.lang), m.locale.message);
    };
    await shows("popup.html", ["tokenHint", "tokenSave", "diagnostics"]);
    await shows("approve.html?sid=x&origin=https://example.com&label=demo", ["requestTitle", "requestHeading", "requestText", "requestSession", "allowSession", "allowAlways", "deny"]);
    await shows("diag.html", ["diagTitle", "diagHeading", "diagText", "diagRun", "diagResult", "diagNotRun"]);
    console.log(`ok ${l}: interface shown in ${m.locale.message}`);
  } finally {
    await ctx.close();
  }
}
