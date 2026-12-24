# @project516/yt-dlp-wasm

This package runs yt-dlp unmodified on [Pyodide](https://pyodide.org), in browsers and Node.js, behind a small JavaScript API. To see it work before you install it, try the [demo](https://yt-dlp-wasm.project516.dev).

```sh
pnpm add @project516/yt-dlp-wasm
```

In a browser, Pyodide runs in a module worker the library starts, so the page stays responsive.

```js
import { createYtDlp } from '@project516/yt-dlp-wasm';

const ytdlp = await createYtDlp({ corsProxy: 'https://your-proxy.workers.dev/' });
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

`yt-dlp-wasm` is also a command that takes the arguments of `yt-dlp`.

### Options

`createYtDlp(options)` takes these, all optional:

- `corsProxy`, `corsProxyKey`: URL and access key of a CORS proxy.
- `cookies`: the text of a Netscape `cookies.txt` file. `extractInfo` and `download` use it as `cookiefile` unless their options set one. `run` adds `--cookies` unless the arguments have `--cookies` or `--no-cookies`. The file stays in Pyodide's memory and is never written to disk. In a browser the cookies go through your CORS proxy, and whoever runs it can see them, so use cookies only with a proxy you trust.
- `pyodideIndexURL`: where Pyodide loads from. The default is jsDelivr in browsers and the installed `pyodide` package in Node.js. Another version of Pyodide makes the start several times slower, and in Node.js so does setting this at all.
- `ffmpegCoreURL`: where the ffmpeg.wasm core loads from in browsers. The default is `@project516/ffmpeg-wasm-core-jspi` on jsDelivr. The directory must hold its `ffmpeg-core.js` and `ffmpeg-core.wasm` from `dist/esm`.
- `snapshotURL`: the snapshot that yt-dlp starts from in browsers. The default is `dist/snapshot.bin` in the package, next to the module, so a bundler has to serve that folder or you pass this.
- `wheelURL`: a yt-dlp wheel to install in browsers instead of starting from the snapshot. This is a smaller download but a slower start.
- `cacheDir`: a directory that keeps yt-dlp's cache for later instances in Node.js, which makes repeated YouTube extractions faster. By default the cache is in memory. The `yt-dlp-wasm` command uses `~/.cache/yt-dlp-wasm`.
- `storage`: set to `'opfs'` in a browser to keep downloads on disk instead of in memory. See [Large files in a browser](#large-files-in-a-browser).
- `env`: environment variables for Python.
- `onLog(line, stream)`: receives each line yt-dlp writes to stdout or stderr.

The returned object has these methods:

- `run(args)` takes the arguments of `yt-dlp` and resolves with the exit code.
- `extractInfo(url, options)` resolves with the info dict.
- `download(urlOrInfo, options, { onProgress, outputDir })` downloads. Pass the info dict from `extractInfo` so the page is not extracted twice.
- `close()` waits for running calls, then releases Pyodide.
- `terminate()` stops at once in a browser, and running calls reject. In Node.js, Python cannot be interrupted in process, so `terminate()` only refuses new calls.

The `options` are the keys of yt-dlp's Python `YoutubeDL` options, as JSON. Calls on one instance run one at a time.

A browser `download` resolves with `{ name, data, mimeType }` for each file, with `data` a `Uint8Array` moved out of the worker without a copy, and frees the file from memory. A Node.js `download` resolves with `{ name, path, size, mimeType }`. Progress events carry `status`, `downloadedBytes`, `totalBytes`, `speed` and `eta`, and postprocessor events carry `postprocessor` and `status`. Types are in `src/index.d.ts`.

### Large files in a browser

By default a browser download stays in memory until your page saves it, and a merge holds the video, the audio and the result at once. With `storage: 'opfs'` they are on disk, in the browser's origin private file system.

```js
const ytdlp = await createYtDlp({ storage: 'opfs' });
const [{ name, file, remove }] = await ytdlp.download('https://example.com/video');
link.href = URL.createObjectURL(file);
link.download = name;
```

`download` then resolves with `{ name, file, mimeType, remove }` for each file. `file` is a `File` that you can still read after `close()`. Call `remove()` once the user has saved it, because a browser does not report when a save finishes. Files you do not remove are deleted the next time a page on your site uses this option, after the page that made them has closed. To delete them sooner, call `removeLeftovers()` when your page loads. It does not start yt-dlp.

A merge needs free space for about twice the size of the result. When the browser's limit for your site is reached, `download` rejects with an error whose `type` is `QuotaExceededError`. With yt-dlp's `ignoreerrors` option it resolves with the files that did fit, and the log has the error. Some browsers do not allow this storage in private windows. The files are then in memory, and the result looks the same.

### JSPI and the CORS proxy

yt-dlp makes blocking network and ffmpeg calls. Pyodide waits on them with JavaScript Promise Integration (JSPI), which current versions of Chrome, Firefox, Safari and Node.js support. On an older browser or Node.js, `createYtDlp` fails with a message that names the versions you need.

A browser blocks a request to another origin unless that origin allows it, and most sites do not. Set `corsProxy` to your own deployment of [`packages/cors-proxy`](https://github.com/Project516/yt-dlp-wasm/tree/master/packages/cors-proxy), which runs as a Cloudflare Worker or on a Linux machine at home. Node.js sends requests directly and needs no proxy.
