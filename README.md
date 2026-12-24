# yt-dlp-wasm

yt-dlp-wasm runs [yt-dlp](https://github.com/yt-dlp/yt-dlp) in the browser and in Node.js through WebAssembly. It has no server of its own.

**[Try the demo](https://yt-dlp-wasm.project516.dev).** Paste a link, and your browser downloads the video or its audio.

![The demo downloads a trailer from YouTube and saves it as an MP4 file](docs/demo.gif)

<sub>Sped up while the runtime loads and the video downloads. Video: [Cosmos Laundromat, Pilot: Trailer](https://www.youtube.com/watch?v=u8Y6S6ev-Vg) by the Blender Foundation, [CC BY](https://creativecommons.org/licenses/by/3.0/).</sub>

The download logic runs on the user's device, so a web page or a Node.js program can fetch video without a backend that hosts yt-dlp.

It is a fork of yt-dlp. The extractors, format selection, output templates, and options are upstream's code.

## How it works

[Pyodide](https://pyodide.org) is CPython compiled to WebAssembly. It runs the unmodified yt-dlp Python code in a browser worker or in Node.js. Code that depends on something the platform lacks is replaced by a wasm-specific piece:

- **Fetch request handler.** Sends yt-dlp's HTTP requests with the host's `fetch`, since Pyodide has no raw sockets.
- **ffmpeg bridge.** Runs the `ffmpeg` and `ffprobe` commands that yt-dlp issues on [ffmpeg.wasm](https://github.com/Project516/ffmpeg.wasm), a fork maintained alongside this project, instead of starting a subprocess.
- **YouTube JS challenge provider.** Runs the [EJS solver](https://github.com/yt-dlp/ejs) that YouTube needs on the host's own JavaScript engine.
- **CORS proxy.** A small proxy in [`packages/cors-proxy`](packages/cors-proxy) that relays requests for browsers. It runs as a Cloudflare Worker or on a Linux machine at home. It also carries the headers browsers refuse to set, so cookies and redirects work as they do in Node.js.

The wasm code lives in new files and in small changes to upstream files that apply only when `sys.platform == 'emscripten'`. That keeps merges from upstream cheap.

## Trade-offs

- **CORS.** A web page can't read responses from most other sites, so in the browser yt-dlp's requests go through a CORS proxy. The proxy only relays requests and responses. Extraction, downloading and ffmpeg run in the browser. Whoever runs the proxy can see the traffic, including cookies, so run your own for anything private. Node.js needs no proxy.
- **First load.** The first visit downloads about 20 MB compressed: Pyodide, and a snapshot of its memory with yt-dlp and its Python packages already loaded. The first ffmpeg command, such as a merge of video and audio, downloads about 10 MB more for ffmpeg.wasm. The browser caches these files, so later visits start in about a second on a fast computer.
- **Memory.** In the browser, a download stays in the tab's memory until the page saves it. A merge keeps the video and audio in memory while ffmpeg.wasm writes the output, so it needs room for all three. Long or high-resolution videos can fail on phones and low-memory devices. The library can [keep them on disk instead](packages/yt-dlp-wasm/README.md#large-files-in-a-browser), as the demo does. In Node.js, files go to disk.

## Try it in your browser

The demo at <https://yt-dlp-wasm.project516.dev> runs yt-dlp in your browser and saves a video or its audio as a file. It needs a browser with JSPI (see below) and sends its requests through a rate limited proxy meant for personal use. If a site asks you to sign in, you can load a cookies.txt file in the demo's Cookies settings. Whoever runs the proxy can see the cookies, so load them only if you trust it. The file stays in memory until you close the page. Its source is in [`apps/demo`](apps/demo).

## Use it as a library

[`@project516/yt-dlp-wasm`](https://www.npmjs.com/package/@project516/yt-dlp-wasm) on npm wraps yt-dlp on Pyodide in a small JavaScript API for browsers and Node.js.

```sh
pnpm add @project516/yt-dlp-wasm
```

In a browser, Pyodide runs in a module worker the library starts, so the page stays responsive.

```js
import { createYtDlp } from '@project516/yt-dlp-wasm';

const ytdlp = await createYtDlp({ corsProxy: 'https://your-proxy.example/' });
const info = await ytdlp.extractInfo('https://example.com/video');
const [file] = await ytdlp.download(info, { format: 'bestaudio' }, {
  onProgress: ({ status, downloadedBytes, totalBytes }) => console.log(status, downloadedBytes, totalBytes),
});
const url = URL.createObjectURL(new Blob([file.data], { type: file.mimeType }));
ytdlp.close();
```

In Node.js, Pyodide runs in the same process and files are written to disk.

```js
import { createYtDlp } from '@project516/yt-dlp-wasm';

const ytdlp = await createYtDlp();
const [file] = await ytdlp.download('https://example.com/video', { format: 'bestaudio' }, { outputDir: './downloads' });
console.log(file.path);
await ytdlp.close();
```

The package also installs a `yt-dlp-wasm` command that takes the arguments of `yt-dlp`.

Options, methods and return values are in the [package README](packages/yt-dlp-wasm/README.md) and the types in [`src/index.d.ts`](packages/yt-dlp-wasm/src/index.d.ts).

### JSPI and the CORS proxy

yt-dlp makes blocking network and ffmpeg calls. Pyodide waits on them with JavaScript Promise Integration (JSPI), which current versions of Chrome, Firefox, Safari and Node.js support. On an older browser or Node.js, `createYtDlp` fails with a message that names the versions you need.

A browser blocks a request to another origin unless that origin allows it, and most sites do not. Set `corsProxy` to your own deployment of [`packages/cors-proxy`](packages/cors-proxy). Its README shows how to run one on Cloudflare's free plan, or on an always-on Linux machine at home. YouTube often refuses requests from Cloudflare Workers, because they share datacenter IP addresses, so use a proxy at home for YouTube. Node.js sends requests directly and needs no proxy.

## Differences from yt-dlp

Where the platform cannot do what yt-dlp does, yt-dlp-wasm behaves differently:

- In the browser, requests go through the CORS proxy, so sites see the proxy's IP address. Some sites challenge datacenter addresses.
- There is no impersonation, because `curl_cffi` is not available.
- There is no proxy support, no client certificate support, and no websocket support.
- There are no threads. `-N` still downloads fragments at the same time, but the few downloaders that need a background thread, such as the one for Niconico live streams, do not work.
- ffmpeg can't open network inputs, so the ffmpeg downloader is unavailable. yt-dlp's own HLS and DASH downloaders are used instead.
- In the browser, downloads stay in memory by default, and `--cookies-from-browser` can't read the browser's cookies.

## Options

The options are the same as yt-dlp's. For the full reference see the [upstream README](https://github.com/yt-dlp/yt-dlp#usage-and-options). Options that depend on a feature listed above, such as `--proxy` or `--impersonate`, do not work here.

## Development

This is a pnpm monorepo. The Python package stays at the root as in upstream. The JavaScript lives in `packages/yt-dlp-wasm` (the library, CLI and Pyodide test harness), `packages/cors-proxy`, and the demo site in `apps/demo`. You need current Node.js and Python, and the Python packages in `bundle/requirements/build.txt`. The minimum versions are `engines` in `packages/yt-dlp-wasm/package.json` and `requires-python` in `pyproject.toml`.

```shell
pnpm install
pnpm lint
cd packages/yt-dlp-wasm
pnpm build   # the yt-dlp wheel, needed by the tests, the CLI and the demo
pnpm test
```

Run `pnpm test` in `packages/cors-proxy` and `apps/demo` for their tests. `pnpm dev` in `apps/demo` serves the demo. The default demo proxy only allows the live demo's origin, so open Proxy settings and use a proxy whose `ALLOWED_ORIGINS` includes `http://localhost:*`, such as your own personal Worker.

The test harness runs yt-dlp's own test suite inside Pyodide. Its test servers run on `python3`, which needs the packages in `bundle/requirements/test.txt` and `default.txt`. The same suite runs on native CPython with `python -m devscripts.run_tests core`. Both must pass.

```shell
cd packages/yt-dlp-wasm
node test-harness/run-tests.mjs core
node test-harness/run-tests.mjs test/test_utils.py --pytest-args='-x'
```

Pushes to `master` deploy the demo to GitHub Pages and the proxies to Cloudflare. To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Relationship to upstream

This fork tracks the stable releases of `yt-dlp/yt-dlp`. A daily workflow merges each new release tag and publishes a new minor version of the npm package, and the release notes name the yt-dlp version it is based on. Bugs that also happen with regular yt-dlp, such as a broken site or a missing extractor, belong in the [upstream issue tracker](https://github.com/yt-dlp/yt-dlp/issues/new/choose). Upstream does not accept reports written with AI tools, so write them yourself. Bugs that only happen under WebAssembly belong in the [issues of this repository](https://github.com/Project516/yt-dlp-wasm/issues).

Upstream's release builds, installation methods, and update channels do not apply to this fork. Upstream's [Changelog](Changelog.md) is kept as history.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The maintainer is listed in [Maintainers.md](Maintainers.md).

## License

The fork's own changes and additions are licensed under [AGPL-3.0-or-later](LICENSE). Code that comes from yt-dlp keeps upstream's [Unlicense](LICENSE.upstream). The Unlicense is compatible with the AGPL, so the combined work is distributed under the AGPL.

Releases of upstream yt-dlp bundle third-party code under other licenses. See [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt).

## Credits

yt-dlp-wasm is built on [yt-dlp](https://github.com/yt-dlp/yt-dlp), itself a fork of [youtube-dl](https://github.com/ytdl-org/youtube-dl). Thanks to the people credited in [CONTRIBUTORS](CONTRIBUTORS) for the code it runs.
