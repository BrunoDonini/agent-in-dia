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

You need [Dia](https://www.diabrowser.com), Node 20 or later, and Claude Code or the Claude desktop app. There is nothing to build.

### Let Claude install it

Paste this into Claude Code. It does everything except the two steps inside Dia, which only you can do:

```text
Install Agent in Dia from https://github.com/BrunoDonini/agent-in-dia by following the "Step by step" section of its README.
Clone it into ~/agent-in-dia and register the server for all my projects. Copy the token to my clipboard without printing or reading it.
Then tell me how to load the extension in Dia and where to paste the token.
```

### Step by step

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

If you closed that page, open it again from the extension's icon or from `chrome-extension://onogfjecbejkeccmflpmpdnhapbppfkp/popup.html`. If the icon is hidden, look for **Pin Extensions** in Dia's extensions menu: you also need it to share a tab.

**4. Connect Claude Code**, for all your projects:

```sh
claude mcp add --scope user dia -- node "$PWD/plugin/dist/server.mjs"
```

Start a new session and ask: *"Open example.com in Dia and tell me what it says."* Dia shows the approval page, you choose, and Claude goes on.

<details>
<summary><b>As a Claude Code plugin</b></summary>

<br>

Use this instead of step 4, not together with it:

```sh
claude plugin marketplace add BrunoDonini/agent-in-dia
claude plugin install agent-in-dia@agent-in-dia
```

Claude Code then names the server `plugin:agent-in-dia:dia` instead of `dia`.

</details>

<details>
<summary><b>Claude desktop app</b></summary>

<br>

For chats in the app, use this instead of step 4. Download `agent-in-dia-<version>.mcpb` from the [latest release](https://github.com/BrunoDonini/agent-in-dia/releases/latest), or build it with `npm run mcpb`, and open it: the app shows **Agent in Dia** and installs it with one click. It runs on the Node.js that comes with the app.

The Code tab of the app reads Claude Code's settings, so step 4 covers it.

</details>

<details>
<summary><b>Something does not work</b></summary>

<br>

- **"The extension is not connected":** check that Dia is open and that the token is in the popup. After a session starts, connecting can take up to 30 seconds.
- **"Not allowed by enterprise policy":** your organization restricts MCP servers or plugins. Ask your administrator.
- **The plugin is installed, but its server is missing from `claude mcp list`:** the same kind of policy can hide it without a message. Ask your administrator, or use step 4 if the policy allows a server named `dia`.
- **Anything else:** in the popup choose **Diagnostics**, then **Run**. It takes about a minute. Attach the report to your [issue](https://github.com/BrunoDonini/agent-in-dia/issues).

</details>

<details>
<summary><b>Updating</b></summary>

<br>

Run `git pull`, reload the extension from `chrome://extensions` and restart Claude. If you use the plugin, also run `claude plugin update agent-in-dia@agent-in-dia`; in the desktop app, install the new `.mcpb`. The token stays the same. Every [release](https://github.com/BrunoDonini/agent-in-dia/releases) also has the extension alone as a zip.

</details>

## Tools

| Area | Tools |
|---|---|
| Tabs | `tabs_list` `tab_open` `tab_navigate` `tab_show` `tab_close` |
| Reading | `page_read` `wait_for` `screenshot` `console_logs` |
| Actions | `click` `type_text` `select_option` `press_key` `scroll` |
| Connection | `status` |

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

Each Claude session starts its own server, up to five at once, with separate tabs and approvals. The desktop app counts as one session but takes two of the five places. The project collects no data: what Claude reads goes to Claude, through the app you already use.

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
