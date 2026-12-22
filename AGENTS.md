# yt-dlp-wasm

A fork of [yt-dlp](https://github.com/yt-dlp/yt-dlp) that runs in WebAssembly, in the browser and in Node.js, with no server of its own. The Python code runs unmodified on [Pyodide](https://pyodide.org). The wasm-specific pieces are a fetch-based request handler, an ffmpeg bridge to [ffmpeg.wasm](https://github.com/Project516/ffmpeg.wasm), and a JS challenge provider that uses the host JS engine.

## Principles

- **Behave like upstream yt-dlp.** Extraction, format selection, output templates, downloading and postprocessing work the same. A difference is acceptable only where the platform cannot do the thing, such as raw sockets, threads, subprocesses or browser-forbidden headers.
- **Stay close to upstream so syncs stay cheap.** Add new files instead of editing upstream ones. When an upstream file has to change, keep the edit small and gate it on `sys.platform == 'emscripten'`. Extractor fixes go to yt-dlp/yt-dlp.
- **Run on low-end devices.** Avoid copying downloaded media more often than needed and keep memory use bounded.

## Hazards

1. **Writing to upstream.** `origin` is Project516/yt-dlp-wasm. `upstream` is yt-dlp/yt-dlp, fetch only. yt-dlp bans AI and LLM contributions, so never push, open a PR or issue, or comment there. Hand an upstream bug to the maintainer to report.
2. **Squashing a sync.** Feature PRs squash merge. Sync PRs land with a merge commit and stay one commit, or every later sync conflicts. See [00_sync-and-release.md](docs/operations/00_sync-and-release.md).
3. **Fixing upstream code here.** A bug that also happens with regular yt-dlp is fixed in yt-dlp/yt-dlp by a human and arrives with the next sync.

## Verifying

- Run `pnpm install` once at the root. One lockfile covers every package.
- `pnpm lint` at the root checks the fork's files.
- Run `pnpm build` in `packages/yt-dlp-wasm` before the library tests or the CLI.
- `pnpm test` in `packages/yt-dlp-wasm`, `packages/cors-proxy` or `apps/demo` runs that package's Node.js tests.
- `node test-harness/run-tests.mjs <test file>` in `packages/yt-dlp-wasm` runs upstream's Python tests inside Pyodide. `python -m devscripts.run_tests <test file>` at the root runs them on native CPython.
- Run single test files. Full suites, the Playwright tests and heavy builds run in CI.
- Read [01_testing.md](docs/internals/01_testing.md) before changing a test for wasm.

## Pull requests

- Fill in [the PR template](.github/PULL_REQUEST_TEMPLATE.md).
- Every required check must pass and project516-review-bot must approve the head commit. See [01_review.md](docs/operations/01_review.md) for wrong findings, CodeRabbit and Dependabot.

## Documentation

Most code changes need no doc change. Agents can read the code.

- `docs/internals/` holds decisions, constraints that cross components, and traps the source does not show. If reading the code answers the question, leave it out.
- `docs/operations/` holds the sync, release, deploy and review runbooks.
- User docs are the READMEs: the root one, `packages/yt-dlp-wasm` (shown on npm) and `packages/cors-proxy`.
- Do not copy version numbers or limits that change with releases. In user docs, say what the reader needs in plain words ("a current Node.js") and let the tool report the exact version. In developer docs, name the file that sets it. `pnpm lint` flags runtime version numbers in docs. Stable interfaces, such as a default port, can stay.
- Do not list fields, constants or control flow, keep file catalogs, or append PR summaries. When a documented decision changes, rewrite or remove the text.
- A local reason the code cannot show goes in a short comment next to it.

## Plans and work artifacts

- Do not commit plans, research notes or agent scratch files.
- Track open work in GitHub issues. A merged PR is the implementation record.

## Where code lives

- `yt_dlp/`, `test/`, `devscripts/`, `bundle/`, `pyproject.toml`: upstream's Python, kept at the root so syncs stay cheap. `FORK_FILES` in `scripts/lint.mjs` lists the fork's own files there.
- `packages/yt-dlp-wasm`: the library `@project516/yt-dlp-wasm`. `src/` is the library, `bin/` the CLI, `scripts/` the wheel build and pins, `test/` the Node.js tests, `test-browser/` the Playwright tests and `test-harness/` the Pyodide test runner.
- `packages/cors-proxy`: the CORS proxy, as a Cloudflare Worker and as a Node.js service for a home machine.
- `apps/demo`: the demo site, plain HTML, CSS and JS built with Vite. [PRODUCT.md](apps/demo/PRODUCT.md) is its design brief.
- `.github/sync/`: the upstream merge scripts. `.github/parity/`: the report for the manual `Site parity` workflow.
- `scripts/lint.mjs`: the fork's lint.

### Docs by area

| Area | Read first |
| --- | --- |
| Terms | [00_glossary.md](docs/internals/00_glossary.md) |
| Tests under Pyodide | [01_testing.md](docs/internals/01_testing.md) |
| Snapshot start, code that runs at import | [02_snapshot.md](docs/internals/02_snapshot.md) |
| Upstream sync, release, deploys | [00_sync-and-release.md](docs/operations/00_sync-and-release.md) |
| Review bot, CodeRabbit, Dependabot | [01_review.md](docs/operations/01_review.md) |
| CORS proxy setup and settings | [packages/cors-proxy/README.md](packages/cors-proxy/README.md) |
