// Renders assets/icon.svg to the sizes in use: CHROMIUM=/path/to/chromium node scripts/icons.mjs
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const svg = readFileSync("assets/icon.svg", "utf8");
const files = { 512: "plugin/.claude-plugin/icon.png" };
for (const size of [16, 32, 48, 128]) files[size] = `extension/icons/${size}.png`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
for (const [size, path] of Object.entries(files)) {
  const page = await browser.newPage({ viewport: { width: +size, height: +size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path, omitBackground: true });
}
await browser.close();
