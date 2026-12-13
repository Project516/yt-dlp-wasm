# Contributing to yt-dlp-wasm

## Where an issue goes

Open an issue here if the problem comes from running in WebAssembly: the fetch request handler, the ffmpeg bridge, the YouTube JS challenge provider, or anything that works with regular yt-dlp on a desktop and fails under Pyodide.

Report to [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp/issues/new/choose) if the same URL and options fail with regular yt-dlp. That covers broken sites, extractor bugs, new site requests, and bugs in options. This fork runs upstream's code unmodified, so a fix there reaches this fork on the next sync.

If you are not sure, run the same command with regular yt-dlp first.

yt-dlp does not accept issues, pull requests or comments written with AI or LLM tools. See [its policy](https://github.com/yt-dlp/yt-dlp/blob/master/CONTRIBUTING.md#no-ai--no-llm-policy). Write anything you send there yourself.

## Opening an issue

Use one of the templates and fill in every required field. For a bug, include:

- the host (browser and version, or Node.js version)
- the URL and options
- the complete output of the run with `-v`

Keep to one problem per issue.

This fork follows upstream's policy on piracy. It does not support sites that mainly serve copyright-infringing content or only DRM-protected content. See [the upstream policy](https://github.com/yt-dlp/yt-dlp/blob/master/CONTRIBUTING.md#is-the-website-primarily-used-for-piracy).

## Pull requests

Open pull requests against `master` of [Project516/yt-dlp-wasm](https://github.com/Project516/yt-dlp-wasm). They are squash merged.

A pull request needs the required checks to pass and one approval from project516-review-bot. CodeRabbit also comments on pull requests, but its review does not approve or block them. Upstream syncs are the exception to squashing. A workflow opens them and merges them with a merge commit, so do not open one by hand.

- Behave like upstream yt-dlp. A difference is acceptable only where the platform cannot do the thing, such as raw sockets, threads, subprocesses, or browser-forbidden headers.
- Add new files instead of editing upstream ones. When an upstream file has to change, keep the edit small and gate it on `sys.platform == 'emscripten'`.
- Keep memory use bounded and avoid copying downloaded media more than needed.
- Send extractor fixes and new extractors to upstream, not here. Upstream's no-AI policy applies to them.
- Your changes are released under AGPL-3.0-or-later. See [LICENSE](LICENSE).

## Tests

CI runs every suite on each pull request. Before you open one, run the tests for what you changed, as shown under [Development](README.md#development) in the README. Native CPython and Pyodide must both pass.

Change a test for wasm only when it hits a platform limit. See [docs/internals/01_testing.md](docs/internals/01_testing.md).

## Code style

Code style, hatch setup, and the linter settings are the same as upstream. See [upstream's developer instructions](https://github.com/yt-dlp/yt-dlp/blob/master/CONTRIBUTING.md#developer-instructions).
