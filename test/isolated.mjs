// A copy of the build on ports of its own. On the real ones the tests would need every Claude session closed, and the
// extension under test would reach the servers of those that are open.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const free = (port) =>
  new Promise((r) => {
    const s = createServer();
    s.on("error", () => r(false));
    s.listen(port, "127.0.0.1", () => s.close(() => r(true)));
  });

/** Below the range from which systems pick ports by themselves, or another program could take one before the server does. */
async function freePorts() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const first = 20000 + Math.floor(Math.random() * 10000);
    const ports = [0, 1, 2, 3, 4].map((i) => first + i);
    if ((await Promise.all(ports.map(free))).every(Boolean)) return ports;
  }
  throw new Error("no five free ports in a row");
}

export const PORTS = await freePorts();

const dir = mkdtempSync(join(tmpdir(), "build-"));
export const EXT = join(dir, "extension");
export const SERVER = join(dir, "plugin/dist/server.mjs");
cpSync("extension", EXT, { recursive: true });
cpSync("plugin", join(dir, "plugin"), { recursive: true });
for (const file of [SERVER, join(EXT, "background.js"), join(dir, "plugin/extension/background.js")]) {
  const parts = readFileSync(file, "utf8").split("var PORTS = [17861, 17862, 17863, 17864, 17865];");
  assert.equal(parts.length, 2, `${file}: ports not found, so the tests would use the real ones`);
  writeFileSync(file, parts.join(`var PORTS = ${JSON.stringify(PORTS)};`));
}
