// Copies the extension into the plugin, so that an installed server can put it in a folder of its own.
import { cpSync, rmSync } from "node:fs";

rmSync("plugin/extension", { recursive: true, force: true });
cpSync("extension", "plugin/extension", { recursive: true, filter: (path) => !path.endsWith(".DS_Store") });
