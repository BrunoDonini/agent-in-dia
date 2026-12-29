<div align="center">

<img src="assets/icon.svg" width="112" alt="Agent in Dia icon">

# Agent in Dia

**Bring your own agent to the Dia browser.**

Claude opens tabs, reads pages, clicks and types in [Dia](https://www.diabrowser.com),<br>
in your signed-in sessions, and only on the sites you approve.

[![CI](https://github.com/BrunoDonini/agent-in-dia/actions/workflows/ci.yml/badge.svg)](https://github.com/BrunoDonini/agent-in-dia/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/BrunoDonini/agent-in-dia?color=15173d)](https://github.com/BrunoDonini/agent-in-dia/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-15173d)](LICENSE)

[Quick start](#quick-start) · [Tools](#tools) · [Security](#you-stay-in-control) · [How it works](#how-it-works) · [FAQ](#faq)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.png">
  <img src="assets/hero-light.png" width="900" alt="The approval page, which asks whether Claude may use example.com, next to the popup with the list of allowed sites">
</picture>

</div>

## Why

**Agent in Dia exists because Claude in Chrome does not work in Dia.**

[Claude in Chrome](https://code.claude.com/docs/en/chrome) is Anthropic's extension for letting Claude use your browser. It installs in Dia and even pairs with it, but then every tool that needs a tab fails with errors such as `Tab not found for session ID`. The problem is reported in [anthropics/claude-code#114799](https://github.com/anthropics/claude-code/issues/114799), open as of December 2026.

Agent in Dia is an independent answer to that gap: a small extension and a local server, written from scratch and tested on Dia itself.

| | Claude in Chrome | Agent in Dia |
|---|---|---|
| Works in Dia | Pairs, then tab tools fail | **Yes** |
| Approval | Per site | Per site, separate for `http` and `https`, and per session |
| Read pages, click, type, screenshots, console | Yes | Yes |
| Network log, file upload, GIF recording | Yes | Not yet |
| Arbitrary JavaScript on the page | Yes | No, by design |
| Maintained by | Anthropic | Independent, unofficial |

If Claude in Chrome works in your browser, we recommend it: it is the official extension and offers more features. Agent in Dia is the alternative for Dia, and for other Chromium-based browsers where Claude in Chrome does not work properly.

## What you can ask

```text
Open localhost:3000 in Dia, fill in the sign-up form with test data and tell me what breaks.
```

```text
Look at the tab I just shared and summarize the discussion, with the open questions first.
```

```text
Reload the page, read the console and find where this exception comes from.
```

Claude works in background tabs, so you can keep browsing in the meantime. Ask to see a tab and Claude brings it to the front.

## Quick start

You need [Dia](https://www.diabrowser.com), Node 20 or later, and Claude Code. For chats in the Claude desktop app, see [below](#claude-desktop-app).

**1. Install the plugin**, for all your projects:

```sh
claude plugin install agent-in-dia --marketplace BrunoDonini/agent-in-dia
```

**2. Connect Dia.** Start a new Claude Code session and write *"Connect Dia"*. The first time, Claude tells you how to load the extension:

- in Dia open `chrome://extensions`, turn on **Developer mode** and choose **Load unpacked**;
- the folder is `~/.agent-in-dia/extension` and its path is already on your clipboard: press ⌘⇧G, ⌘V and Enter;
- check that **Agent in Dia** is turned on: if it was off before, loading it again does not turn it on.

**3. Pair it.** Write *"Connect Dia"* again: Claude copies the token without seeing it and Dia shows the page that takes it. Press ⌘V.

Now ask: *"Open example.com in Dia and tell me what it says."* Dia shows the approval page, you choose, and Claude goes on.

Or let Claude Code do step 1 and guide you through the rest:

```text
Install Agent in Dia: run claude plugin install agent-in-dia --marketplace BrunoDonini/agent-in-dia
Then tell me to start a new session and write "Connect Dia" there.
```

To share a tab you need the extension's icon: if it is hidden, look for **Pin Extensions** in Dia's extensions menu.

### Step by step, from the repository

Everything by hand, to see exactly what you install. There is nothing to build: the repository has the built files, and CI checks that they match the sources.

**1. Get the project**, in a folder you will keep: Dia loads the extension from there.

```sh
git clone https://github.com/BrunoDonini/agent-in-dia.git
cd agent-in-dia
```

**2. Load the extension.** In Dia open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the `extension` folder.

**3. Pair it.** Copy the token, then paste it on the page that the extension opened in Dia:

```sh
node plugin/dist/server.mjs --print-token | pbcopy
```

If you closed that page, open it again from the extension's icon or from `chrome-extension://onogfjecbejkeccmflpmpdnhapbppfkp/popup.html`.

**4. Connect Claude Code**, for all your projects. Use this instead of the plugin, not together with it:

```sh
claude mcp add --scope user dia -- node "$PWD/plugin/dist/server.mjs"
```

### Claude desktop app

For chats in the app, download `agent-in-dia-<version>.mcpb` from the [latest release](https://github.com/BrunoDonini/agent-in-dia/releases/latest), or build it with `npm run mcpb`, and open it: the app shows **Agent in Dia** and installs it with one click. It runs on the Node.js that comes with the app. Then write *"Connect Dia"* in a chat and go on from step 2 above.

The Code tab of the app reads Claude Code's settings, so the plugin covers it.

<details>
<summary><b>Something does not work</b></summary>

<br>

Ask Claude *"What is the status of Dia?"*: the answer says what is wrong and what to do. From a terminal, in a clone of the repository:

```sh
node plugin/dist/server.mjs doctor
```

It checks Node, Dia, the registration in Claude Code, the token and the connection.

- **The extension does not answer:** check that Dia is open. After a session starts, connecting can take up to 30 seconds.
- **"Not allowed by enterprise policy":** your organization restricts MCP servers or plugins. Ask your administrator.
- **The plugin is installed, but its server is missing from `claude mcp list`:** the same kind of policy can hide it without a message. Ask your administrator, or register the server from the repository if the policy allows one named `dia`.
- **Anything else:** in the popup choose **Diagnostics**, then **Run**. It takes about a minute. Attach the report to your [issue](https://github.com/BrunoDonini/agent-in-dia/issues).

</details>

<details>
<summary><b>Updating</b></summary>

<br>

1. Update the server:
   - **Plugin:** `claude plugin update agent-in-dia@agent-in-dia`. To have it done for you, type `/plugin` in Claude Code, open **Marketplaces**, choose `agent-in-dia` and turn on auto-update.
   - **Desktop app:** install the new `.mcpb`.
   - **Repository:** `git pull`.
2. Restart Claude.
3. When the extension's icon shows **↑**, open it and press **Reload**. The new files are already in its folder, but they run only when you say so.

The token and the sites you always allow stay.

**From 0.1.0:** that version does not show the arrow, and the server does not update its folder. This once, run `git pull` in the clone you loaded the extension from, or replace the folder of the zip, then reload it in `chrome://extensions`.

With the plugin or the desktop app, move the extension to the folder that the server keeps up to date, so that the next updates arrive with the arrow:

1. In `chrome://extensions` turn off **Agent in Dia**, without removing it.
2. Write *"Connect Dia"* and load the folder that Claude names with **Load unpacked**. It takes the place of the old one.
3. Turn **Agent in Dia** on again.

To replace a clone with the plugin, first run `claude mcp remove --scope user dia` and install the plugin, then start a new session and follow the same three steps.

</details>

<details>
<summary><b>Uninstalling</b></summary>

<br>

1. Remove the server: `claude plugin uninstall agent-in-dia@agent-in-dia`, or `claude mcp remove --scope user dia`, or remove the extension from the settings of the desktop app.
2. Remove **Agent in Dia** from `chrome://extensions`.
3. Delete the token and the extension's folder: `rm -r ~/.agent-in-dia`.

</details>

## Tools

| Area | Tools |
|---|---|
| Tabs | `tabs_list` `tab_open` `tab_navigate` `tab_show` `tab_close` |
| Reading | `page_read` `wait_for` `screenshot` `console_logs` |
| Actions | `click` `type_text` `select_option` `press_key` `scroll` |
| Connection | `connect` `status` |

Clicks and keys are real browser input, not simulated page events, so sites react as they do to you.

## You stay in control

An agent in a signed-in browser is powerful. These limits are enforced by the extension, where the model cannot change them:

- **Your tabs stay yours.** Claude sees only the tabs it opened and those you share with that session.
- **Every site asks first.** Dia comes to the front with the request, you allow it for the session, always, or never, and you are back in the app you were using. For sites you have not approved, Claude gets the address of the site and nothing else.
- **Sensitive fields are off limits.** Password, card and one-time code fields are neither read nor filled.
- **You can stop at any time.** Press **Cancel** on the debugging banner or **Take back** in the popup. When a session ends, its tabs stay open and are yours again after about a minute.
- **No arbitrary code.** There is no tool to run JavaScript or raw browser commands.
- **Local connection.** The server listens on `127.0.0.1` only. Server and extension prove to each other that they know the token, without ever sending it.

> [!IMPORTANT]
> On an approved site Claude acts with your accounts. It is told to ask before purchases, messages and deletions, but that is an instruction, not a safeguard. To enforce it, leave `click`, `type_text` and `press_key` out of Claude Code's allow rules. Screenshots show everything visible on the page, and sensitive fields are recognized only if the page declares them as such.

The full model, with what counts as a vulnerability, is in [SECURITY.md](SECURITY.md).

## How it works

```mermaid
flowchart LR
  A[Claude] <-->|MCP over stdio| B[Local server<br>Node]
  B <-->|WebSocket on 127.0.0.1<br>authenticated both ways| C[Extension<br>approval and limits]
  C <-->|Browser APIs| D[Approved tabs in Dia]
```

Each Claude session starts its own server, up to five at once, with separate tabs and approvals. A session that has no tabs and has not used Dia for 10 minutes frees its place and takes one again when you ask for Dia: until then the popup does not list it, and it asks again for the sites you allowed only for that session. The project collects no data: what Claude reads goes to Claude, through the app you already use.

## Limitations

- Iframes are not read; they appear in screenshots only.
- No file uploads and no network log yet.
- `confirm()` and `prompt()` dialogs are always dismissed.
- If a background tab does not respond, it is brought to the front.
- Password managers such as iCloud Passwords open a frame that blocks the browser's automation. Agent in Dia removes that frame from the tabs Claude is using, so its suggestions close.

## FAQ

<details>
<summary><b>Is this an official project?</b></summary>

<br>

No. It is not affiliated with, or endorsed by, Anthropic or The Browser Company. Claude and Dia are trademarks of their owners.

</details>

<details>
<summary><b>Dia already has its own agent. Why this?</b></summary>

<br>

To use the agent you already work with. Claude Code knows your project: with a browser it can also open what it builds, test it and read the errors.

</details>

<details>
<summary><b>Does it work with other agents or browsers?</b></summary>

<br>

**Agents:** the server speaks standard MCP, so other clients can connect, but only Claude is supported and the interface mentions it by name.

**Browsers:** the extension uses standard Chromium APIs, so it can also run in other browsers based on Chromium 125 or later. So far it has been tested only in Dia and Chrome for Testing. On macOS the server brings Dia to the front when a site needs your approval: for another browser, set the `AGENT_IN_DIA_APP` environment variable of the server to its bundle ID, or leave it empty to turn this off.

</details>

<details>
<summary><b>Why does the browser say it is being debugged?</b></summary>

<br>

Real clicks, keys and background screenshots need Chromium's debugger, and the browser always announces it. The banner goes away when the session ends.

</details>

<details>
<summary><b>What if Claude in Chrome starts working in Dia?</b></summary>

<br>

Good news: use the one you prefer. Agent in Dia keeps stricter limits, Claude in Chrome does more.

</details>

## Contributing

Issues and pull requests are welcome: start from [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities in private, as described in [SECURITY.md](SECURITY.md).

The interface is in English and Italian. To add a language, translate `extension/_locales/en/messages.json` into a new folder.

## License

[MIT](LICENSE) © Bruno Donini. The bundled server includes [third-party packages](plugin/THIRD_PARTY_LICENSES.txt).
