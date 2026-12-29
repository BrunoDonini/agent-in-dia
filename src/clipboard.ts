import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** The tests use a file, or they would overwrite the user's clipboard. */
const FILE = process.env.AGENT_IN_DIA_CLIPBOARD;
export const hasClipboard = !!FILE || process.platform === "darwin";

function read(): string {
  if (FILE) return existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
  return execFileSync("/usr/bin/pbpaste", { encoding: "utf8" });
}
/** The text goes through stdin: arguments are visible to every process. */
export function copy(text: string) {
  if (FILE) writeFileSync(FILE, text, { mode: 0o600 });
  else execFileSync("/usr/bin/pbcopy", { input: text });
}

let secret: string | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;

/**
 * Keeps the text on this Mac, instead of offering it to the user's other devices, and marks it for clipboard managers
 * as something not to record. If that does not work, it is copied like any other text.
 */
export function copySecret(text: string, ms = 120000) {
  secret = text;
  clearTimeout(expiry);
  expiry = setTimeout(forgetSecret, ms);
  if (!FILE) {
    const script = `ObjC.import("AppKit");
const p = $.NSPasteboard.generalPasteboard;
p.prepareForNewContentsWithOptions(1);
p.setStringForType($(${JSON.stringify(text)}), $("public.utf8-plain-text"));
p.setStringForType($(""), $("org.nspasteboard.ConcealedType"));`;
    try {
      execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-"], { input: script, stdio: ["pipe", "ignore", "ignore"], timeout: 5000 });
      if (read() === text) return;
    } catch {
      // Copied below.
    }
  }
  copy(text);
}
/** Empties the clipboard, unless the user has copied something else in the meantime. */
export function forgetSecret() {
  clearTimeout(expiry);
  if (secret === null) return;
  const mine = secret;
  secret = null;
  try {
    if (read() === mine) copy("");
  } catch {
    // Nothing more can be done about it.
  }
}
