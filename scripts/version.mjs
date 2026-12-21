// Checks that every file declares the same version, and that it matches the tag passed as argument, if any.
import { readFileSync } from "node:fs";

const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const versions = {
  "package.json": json("package.json").version,
  "package-lock.json": json("package-lock.json").version,
  "extension/manifest.json": json("extension/manifest.json").version,
  "plugin/.claude-plugin/plugin.json": json("plugin/.claude-plugin/plugin.json").version,
  "src/protocol.ts": /VERSION = "(.+)"/.exec(readFileSync("src/protocol.ts", "utf8"))?.[1],
};
const [, , tag] = process.argv;
if (tag) versions.tag = tag.replace(/^v/, "");
if (new Set(Object.values(versions)).size !== 1) {
  console.error("The versions differ:", versions);
  process.exit(1);
}
console.log(`Version ${versions["package.json"]}`);
