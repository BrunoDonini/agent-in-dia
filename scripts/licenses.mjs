// Collects the licenses of the packages bundled into the server.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const bundle = readFileSync("plugin/dist/server.mjs", "utf8");
const paths = new Set([...bundle.matchAll(/^\/\/ ((?:.*\/)?node_modules\/(?:@[^/\n]+\/)?[^/\n]+)\//gm)].map((m) => m[1]));
if (!paths.size) throw new Error("No bundled packages found in plugin/dist/server.mjs.");

const entries = [...paths].map((path) => {
  const { name, version, license } = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const file = readdirSync(path).find((f) => /^licen[cs]e/i.test(f));
  if (!file) throw new Error(`No license file in ${path}.`);
  return { title: `${name} ${version} (${license})`, text: readFileSync(join(path, file), "utf8").replace(/\r\n/g, "\n").trim() };
});
entries.sort((a, b) => (a.title < b.title ? -1 : 1));
const line = "-".repeat(80);
writeFileSync(
  "plugin/THIRD_PARTY_LICENSES.txt",
  `The server bundled in dist/server.mjs includes the following packages.\n${entries.map((e) => `\n${line}\n${e.title}\n${line}\n\n${e.text}\n`).join("")}`,
);
console.log(`${entries.length} licenses collected`);
