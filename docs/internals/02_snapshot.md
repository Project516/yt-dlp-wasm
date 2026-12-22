# Snapshot start

Installing the Python packages and importing yt-dlp takes most of a start. The library skips both. `pnpm build` runs them once, saves Pyodide's memory and the installed files in `dist/snapshot.bin`, and each start loads that file.

`_makeSnapshot` and `_loadSnapshot` are private Pyodide options. That is acceptable because `pyodide` is pinned to an exact version and the library tests start from the snapshot. A snapshot loads only into the Pyodide build that made it, so another build uses the regular start from the wheel. One snapshot serves both Node.js and browsers.

## Rules for code that runs at import

- A snapshot cannot hold JS objects. Fork code must not create one at import. `pnpm build` fails with "Can't serialize object" when something does.
- A snapshot cannot hold compiled extension modules. `scripts/prepare-snapshot.py` puts stand-ins in place of the native crypto package, and the real modules load on first use.
- Anything yt-dlp chooses at import is the same for every user of a release. `REFRESH` in `src/snapshot.mjs` chooses it again: the random seed, the default User-Agent, the environment and the time zone. Python's `time.timezone` and `time.tzname` keep the build's zone, and yt-dlp does not read them. After an upstream sync that adds such a value, add it there.
- `prepare-snapshot.py` clears every `functools.cache` in yt-dlp, because one of them may hold a fact about the build machine.
- The snapshot also holds the version and features of the pinned ffmpeg.wasm core. A different core from `ffmpegCoreURL` is still reported as the pinned one.
- Environment variables that Python or yt-dlp reads only at import, such as `YTDLP_NO_LAZY_EXTRACTORS`, have no effect.
