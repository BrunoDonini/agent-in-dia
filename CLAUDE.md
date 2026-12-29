# Agent in Dia

Lets Claude use tabs in the Dia browser. Claude in Chrome pairs with Dia but its tab tools fail there (anthropics/claude-code#114799).

```
Claude -stdio- MCP server (src/server.ts) -WebSocket 127.0.0.1:17861-17865- MV3 extension (src/background.ts) -chrome.debugger / scripting- tab
```

- `src/page.ts`: functions injected into pages. They are serialized, so no imports and no outer variables.
- `src/protocol.ts`: message types, ports, extension ID, handshake strings.
- `src/popup.ts`, `src/approve.ts`, `src/diag.ts`: extension pages. They share `extension/ui.css`; `src/origin.ts` shows an origin with its scheme always visible. Their texts are in `extension/_locales`, read through `src/i18n.ts`; tool errors and the diagnostics report stay in English.
- `src/doctor.ts`: the `doctor` command. `src/clipboard.ts`: the token on the clipboard while pairing. `src/extension-folder.ts`: the copy of the extension in `~/.agent-in-dia/extension`.
- `plugin/`: the Claude Code plugin (manifest, `.mcp.json`, server, copy of the extension). `.claude-plugin/marketplace.json` lists it, pinned to the tag of the last release: `main` can hold changes not released yet. Move `ref` only after the new tag exists, or nobody can install.
- The version is repeated in `package.json`, `package-lock.json`, `src/protocol.ts`, `extension/manifest.json` and `plugin/.claude-plugin/plugin.json`: keep them equal. `node scripts/version.mjs` checks it.
- `assets/icon.svg` is the source of every icon: after a change run `CHROMIUM=/path/to/chromium node scripts/icons.mjs`.
- `.github/workflows`: `ci.yml` runs every check; `release.yml` starts by hand from `main`, or on a `v*` tag, and leaves a draft release with the extension as a zip and the `.mcpb`. It never changes a release that exists: publishing a draft creates its tag, which starts it again. Listing drafts needs `contents: write`. Actions are pinned by commit SHA.
- `npm run mcpb` packs the server as `agent-in-dia-<version>.mcpb` for the Claude desktop app. The tools in its manifest come from the running server.
- `plugin/dist/server.mjs`, `plugin/extension`, `plugin/THIRD_PARTY_LICENSES.txt` and `extension/*.js` are build output and are committed, so the plugin installs without a build step.

## Commands

```sh
npm ci && npm run typecheck && npm run build
CHROMIUM=/path/to/chromium npm test                   # end to end
CHROMIUM=/path/to/chromium npm run test:background    # background tabs
CHROMIUM=/path/to/chromium npm run test:locales       # interface languages
CHROMIUM=/path/to/chromium npm run test:setup         # installation, pairing, diagnosis
```

The tests run while Claude sessions are open: `test/isolated.mjs` gives them a copy of the build on free ports. Load the extension and the server from there, never from `extension/` and `plugin/`.

Branded Chrome ignores `--load-extension`: use Chromium or Chrome for Testing. After a build, reload the extension in `chrome://extensions`.

## Status

- Verified on Chrome for Testing 159 (macOS). On Dia 1.62.2 (engine 159) the diagnostics page passes, including background tabs and `tabs.group`, and so does a live session, including a login page with iCloud Passwords, sharing a tab, taking it back and "Always allow" across two sessions. A real Claude Code session (2.1.334) works through `claude mcp add --scope user`.
- On Dia 1.63.0 (macOS 27.2.1, Claude Code 2.1.334) the setup works: `doctor` with Dia open and closed, `connect` with the real clipboard, loading `~/.agent-in-dia/extension` over a clone and updating from the popup, with token and permanent approvals kept. So does giving the port back after 10 minutes and taking one again; sharing a tab in that state was tested on Chrome for Testing only.
- Why the tab tools of Claude in Chrome fail on Dia is unknown. `tabs.group` works there, which makes `tabGroups` an unlikely cause; `windows.create` was not tested.

## Rules that must hold

- Every tool that touches a tab goes through `access()`: the tab belongs to the session or was shared with it, and the origin is approved for that session. `tab_navigate`, `tab_show`, `tab_close` and `tab_open` do their own checks because they do not read the page.
- Approvals are per origin (scheme, host, port) and per session. Only "always" covers every session.
- Tabs never pass from one session to another by themselves. `sweep()` gives those of a session gone for 60 s back to the user, who can share them again.
- The token stays out of reach of page scripts: `storage.local.setAccessLevel` runs before anything else, and nothing connects until it succeeds.
- Approval lives in the extension, never in the server, so the model cannot get around it. Only extension pages may send approval messages.
- Password, one-time code and card fields are neither read nor filled.
- No tool for arbitrary JavaScript or raw CDP.
- The handshake is mutual (HMAC). The server must prove it knows the token too, or whoever grabs the port could drive the browser. Both proofs include the port: without it, a process on a free port could relay the nonce to the real server and pass its proof on. The Origin check alone is not enough: local processes can forge it.
- The token never appears in a tool result or a log. `connect` hands it over through the clipboard, and pairing always needs the user's paste in an extension page.
- What arrives before the handshake (`hello`, `pair`, a failed proof) is unproven: use it only to explain a problem or to show the pairing page.
- The server may update the files in `~/.agent-in-dia/extension`, but only the user reloads the extension. It never touches a clone, a linked folder or a newer version.
- Server and extension update separately: each must work with the previous version of the other.
- Page content returned to the model is marked as untrusted data.
- An action that timed out may have run: never repeat it automatically.

## Lessons already paid for

- Do not use `openerTabId` to inherit tabs. Chromium also sets it on tabs the user opens by hand, which handed private tabs to Claude. Use `webNavigation.onCreatedNavigationTarget`.
- Background tabs produce no frames: clicks get lost and screenshots hang. `awake()` sends `Page.setWebLifecycleState` and `Emulation.setFocusEmulationEnabled`, checks for a frame, and falls back to the foreground.
- Playwright turns on focus emulation and disables background throttling by itself, so it cannot prove background behaviour. `test/background.mjs` avoids it and shows a "no wake-up" control.
- A frame of another extension anywhere in the page blocks the debugger on the whole tab ("Cannot access a chrome-extension:// URL of different extension"). iCloud Passwords opens one as soon as a login field takes focus. `unblocked()` removes such frames and sends the command again.
- "Cannot access..." and "Debugger is not attached" mean the command never ran, so it can be repeated. "Detached while handling command" means it may have run: never repeat it. `type_text` reads the field back instead, because a password manager often interrupts it just after the text went in.
- Attaching again makes `Runtime.enable` replay old console messages: `TabLog.replayed` skips them.
- Log entries keep the origin of their execution context: a tab can visit sites that were never approved.
- On macOS, Chromium asks for the keychain and hangs until answered. Tests that start it by hand need `--use-mock-keychain`.
- The browser lists every refused WebSocket among the extension's errors, but not a refused `fetch`. `listening()` checks each port with `fetch` first, or the list fills up whenever no session is open.
- The desktop app starts the server twice and its chats use only one of them. `AGENT_IN_DIA_SESSION=parent`, set in the `.mcpb` only, derives the session ID from the parent process, so the two count as one session. Several connections can therefore share a `sid`: use `portsOf()` to know whether a session is still there.
- A session gives its port back after 10 minutes without tabs and without using Dia (`release()`), and takes one at the next use (`wake()`). Every tool must go through `wake()`, or it would find no port. Taking the port only at the first use would hide new sessions from the popup, where tabs are shared. `AGENT_IN_DIA_IDLE`, in milliseconds, shortens the wait in the tests.
- On macOS `windows.update` selects the window but does not bring Dia in front of another app (seen on Dia 1.62.2, macOS 27.2.1). After `tab_show`, and when the extension reports an open approval page (`asking`), the server runs `open -b` with Dia's bundle ID. When no approval is left (`answered`) it brings back the app the user was in, unless they moved away from the approval page or `tab_show` ran in the meantime. `AGENT_IN_DIA_APP` changes the browser, and an empty value turns it off, as the tests do.
- An unpacked extension keeps running its old code after its files change, while its pages are read from disk again: the popup compares the two versions and offers only the reload.
- Loading an unpacked extension again from another folder keeps its data, but also its state: if it was turned off, it stays off (seen on Dia 1.63.0).
- `chrome.runtime.reload()` disables an unpacked extension if developer mode is off. In tests, turn it on first.
- The service worker dies after 30 s without traffic: the server pings every 15 s and an alarm reconnects.
- The extension ID is fixed by `key` in the manifest. It is a public key; there is no private key to keep.
