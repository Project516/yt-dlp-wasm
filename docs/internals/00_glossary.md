# Glossary

- **Pyodide**: CPython compiled to wasm with Emscripten. `sys.platform` is `emscripten` there.
- **JSPI**: JavaScript Promise Integration. It lets synchronous Python wait on a JS promise through `pyodide.ffi.run_sync`. Python must be entered through `runPythonAsync` for this to work.
- **Host**: the JS environment Pyodide runs in, a browser worker or Node.js.
- **Fetch handler**: `FetchRH` in `yt_dlp/networking/_fetch.py`, the request handler that sends HTTP requests with the host's `fetch`.
- **ffmpeg bridge**: `src/ffmpeg-bridge.mjs`, which runs yt-dlp's `ffmpeg` and `ffprobe` commands on ffmpeg.wasm instead of a subprocess.
- **CORS proxy**: `packages/cors-proxy/worker.js`, which fetches URLs for browsers. The fetch handler sends every request through it when `YTDLP_CORS_PROXY` is set, with `YTDLP_CORS_PROXY_KEY` as the access key. It returns the real status, headers and cookies in `X-Ytdlp-*` headers, and the fetch handler follows redirects itself.
- **Home proxy**: `packages/cors-proxy/node.mjs`, which runs `worker.js` on Node's http server so requests leave from a residential IP. `setup.sh` installs it as a systemd service that updates itself daily. It refuses private targets unless `ALLOW_PRIVATE_TARGETS=true`.
- **Personal Worker**: the top-level config in `packages/cors-proxy/wrangler.toml`, used by manual deploys and the Deploy to Cloudflare button. `cors-proxy.yml` deploys its own config built from the repo secrets `PERSONAL_PROXY_HOST` and `PERSONAL_PROXY_ORIGINS`, so the origins in `wrangler.toml` do not reach that deploy. The host is never written to the repo.
- **Demo proxy**: the `demo` environment, the public, rate limited proxy that the demo uses by default. It allows only the demo's origin.
- **Library**: `@project516/yt-dlp-wasm`, whose `createYtDlp(options)` is the public API. `src/node.mjs` is the Node.js entry and `src/browser.mjs` the browser entry.
- **Engine**: `src/engine.mjs`, which runs the Python half of the API (`src/python-api.mjs`) for both entries.
- **Worker**: `src/worker.mjs`, the module Web Worker that holds Pyodide in browsers.
- **Wheel**: the pure-Python wheel of `yt_dlp/` that `scripts/build-wheel.mjs` builds into `dist/`. The library installs it with micropip.
- **Snapshot**: `dist/snapshot.bin`, Pyodide's memory after `import yt_dlp` plus the installed files. The library starts from it. See [02_snapshot.md](02_snapshot.md).
- **CLI**: `bin/cli.mjs`, which runs yt-dlp through the library in Node.js with the arguments of the real `yt-dlp`.
- **Demo**: `apps/demo`, the site at https://yt-dlp-wasm.project516.dev.
- **Sidecar**: the CPython process that serves the test suite's HTTP servers while the tests run in Pyodide.
- **Sync PR**: the PR from `sync/yt-dlp-<tag>` that merges an upstream release. It merges by itself and starts a release.
