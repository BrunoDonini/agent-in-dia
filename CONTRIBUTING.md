# Contributing

Issues and pull requests are welcome. For a large change, open an issue first. Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in an issue.

## Setup

Requires Node 20 or later, and Chromium or Chrome for Testing: branded Chrome ignores `--load-extension`.

```sh
npm ci
npm run typecheck
npm run build
export CHROMIUM=/path/to/chromium
npm test                   # end to end
npm run test:background    # background tabs
npm run test:locales       # interface languages
npm run test:setup         # installation, pairing and diagnosis
```

`plugin/dist/server.mjs`, `plugin/extension`, `plugin/THIRD_PARTY_LICENSES.txt` and `extension/*.js` are generated and committed, so that users can install without a build. Run the build and commit its output together with the sources.

## Rules that must hold

- Every tool that touches a tab goes through `access()` in `src/background.ts`, or does the same checks.
- Approval is decided by the user in an extension page, never by the server or the model.
- Password, card and one-time code fields are neither read nor filled.
- There is no tool for arbitrary JavaScript or raw debugger commands.
- An action that may have run is never repeated automatically.
- Page content returned to the model is marked as untrusted.

## Pull requests

- Keep each pull request to one topic, and add a test for every change in behavior.
- Write code, comments and commits in English. Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).
- Do not add dependencies without discussing them first.
- Do not change `key` in `extension/manifest.json`: it fixes the extension ID the server accepts.
- For a new interface text, add it to every language in `extension/_locales`.
- Do not copy code from other browser extensions.

## Releases

For maintainers:

1. Merge a pull request that changes the version in every file checked by `node scripts/version.mjs`, with the build output.
2. In Actions, open Release and choose Run workflow on `main`. It runs every check and leaves a draft release.
3. Review the notes and publish the draft. GitHub then creates the tag on the commit that was checked.
4. Merge a pull request that sets `ref` in `.claude-plugin/marketplace.json` to the new tag. Until then, the plugin installs the previous release. Before the tag exists, it would not install at all, and the CI fails.

Pushing a `vX.Y.Z` tag still works in place of step 2. If the version already has a release or a draft, the workflow changes nothing.

By contributing you agree that your work is released under the [MIT license](LICENSE).
