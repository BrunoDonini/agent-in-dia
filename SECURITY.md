# Security policy

Agent in Dia lets an agent act in a browser where you are signed in, so security reports are welcome and come first.

## Reporting a vulnerability

Please do not open a public issue. Use **Report a vulnerability** in the [Security tab](https://github.com/BrunoDonini/agent-in-dia/security) of the repository. Include the version, the browser, the steps to reproduce and the impact. Leave out tokens, passwords and personal data.

Only the latest release receives fixes.

## In scope

- Reading or acting on a tab that was neither opened by the session nor shared with it.
- Reading or acting on a site without the user's approval, or making an approval cover another origin or session.
- Approving a request from a web page, the server or the model instead of the user.
- Reading or filling fields that the HTML declares as password, card or one-time code.
- Connecting to the server or the extension without the token, or obtaining the token from a web page.
- Running arbitrary JavaScript or raw browser commands through the tools.

## Known limits

These are documented choices, not vulnerabilities:

- On an approved site the agent acts as you. Text on the page may try to mislead the model: page content is marked as untrusted, but that is not a guarantee.
- Screenshots show everything visible on the page, including sensitive data.
- Sensitive fields declared as plain text are not recognized.
- A process running as your user can read the token file, and can change the files of an unpacked extension, whether in a clone or in `~/.agent-in-dia/extension`. New files run only after the extension is reloaded.
- While you pair, the token stays on the clipboard until the connection, for two minutes at most, and other apps can read it there. The server asks macOS to keep it off your other devices and marks it as concealed for clipboard managers, but not all of them respect that.
- Before pairing nothing is proven: any local process can bring up the page that takes the token, but gets nothing from it.
