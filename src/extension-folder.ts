import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isOlder } from "./protocol";

/** Next to the server's folder, both in the plugin and in the package for the desktop app. */
const SOURCE = fileURLToPath(new URL("../extension", import.meta.url));

function versionIn(folder: string): string | null {
  try {
    return JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8")).version;
  } catch {
    return null;
  }
}

/**
 * Keeps a copy of the extension in a folder that stays the same across updates, because the browser loads it from there.
 * It is created only when the user asks to connect, and never replaced with an older version. Running it is up to the
 * user: the extension keeps its old code until they reload it.
 */
export function extensionFolder(home: string, create: boolean): string | null {
  const target = join(home, "extension");
  const bundled = versionIn(SOURCE);
  const exists = existsSync(target);
  if (!bundled) return exists ? target : null;
  if (!exists && !create) return null;
  // Whoever put a link here manages that folder.
  if (exists && lstatSync(target).isSymbolicLink()) return target;
  const current = versionIn(target);
  if (current && !isOlder(current, bundled)) return target;

  // Sessions often start together, and may come from two versions of the server.
  const lock = join(home, "extension.lock");
  try {
    if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 30000) rmSync(lock, { recursive: true });
    mkdirSync(lock);
  } catch {
    return target;
  }
  try {
    // The manifest goes last: if the copy is interrupted, its old version makes the next session start over.
    const manifest = join(SOURCE, "manifest.json");
    cpSync(SOURCE, target, { recursive: true, filter: (path) => path !== manifest });
    cpSync(manifest, join(target, "manifest.json"));
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
  return target;
}
