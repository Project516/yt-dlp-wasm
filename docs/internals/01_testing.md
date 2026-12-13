# Testing

## Suites

- Upstream's workflows (`Core test`, `Code check` and the rest) run the Python suite on native CPython. The fork must not break regular yt-dlp.
- `Wasm Tests` (`.github/workflows/wasm.yml`) runs the same core suite inside Pyodide, the library tests in Node.js and Chromium, the demo tests, and the proxy tests, including a real `setup.sh` install on an arm64 runner.

## Changing an upstream test for wasm

A test may change for wasm only when it hits a platform limit, for example a test server started on a thread. Adapt it so it still checks the same behavior where possible. Otherwise skip it on emscripten with a reason that names the limit. Never skip a test because a feature is unfinished.

Prefer a fork-owned hook over an edit to an upstream test file. `test/conftest_wasm.py` adds `Fetch` to upstream's handler parametrizations and applies the wasm and Fetch skips by test id. The root `conftest.py` registers it.

## Test servers

Test HTTP servers cannot run in Pyodide, which has no sockets or threads. `start_http_server` in `test/wasm_helper.py` runs them in the sidecar instead. `test-harness/test-host.mjs` starts the sidecar with `python3`, or with the interpreter in `YTDLP_TEST_PYTHON`. That interpreter needs the packages in `bundle/requirements/test.txt` and `default.txt`.

Tests that start `sys.executable` run in the same Pyodide interpreter instead, through `test-harness/pytest_wasm.py`.
