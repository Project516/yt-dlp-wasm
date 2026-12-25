// The `yt_dlp_host` module Python imports under Pyodide in a browser.
// Mirrors host-node.mjs. Pass `coreUrl` to load the ffmpeg core from somewhere else.
// `store` is an OPFS store that is already mounted in `FS` at `storePath`.
import { coreFactory, createFfmpegRunner } from './ffmpeg-bridge.mjs';
import pkg from '../package.json' with { type: 'json' };

const CORE_URL = `https://cdn.jsdelivr.net/npm/@project516/ffmpeg-wasm-core-jspi@${pkg.dependencies['@project516/ffmpeg-wasm-core-jspi']}/dist/esm`;
const JS_TIMEOUT_MS = 120_000;

// Captures console.log as stdout and cuts off network access.
const PRELUDE = `
const __stdout = [];
console.log = (...args) => __stdout.push(args.join(' '));
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
  self[name] = undefined;
}
`;
const EPILOGUE = `
;postMessage(__stdout.map((line) => line + '\\n').join(''));
`;

// Runs the script in a throwaway Worker and resolves with what it logged.
function runJs(script) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([PRELUDE, script, EPILOGUE], { type: 'text/javascript' }));
    const worker = new Worker(url);
    const finish = (settle, value) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      settle(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error(`JS worker timed out after ${JS_TIMEOUT_MS} ms`)), JS_TIMEOUT_MS);
    worker.onmessage = (event) => finish(resolve, event.data);
    worker.onerror = (event) => finish(reject, new Error(`JS worker failed: ${event.message}`));
  });
}

export function createHost({ FS, coreUrl = CORE_URL, store, storePath }) {
  coreUrl = coreUrl.replace(/\/$/, '');
  let factory;
  const createCore = async (options) => {
    factory ??= (async () => {
      const [{ default: createFFmpegCore }, module] = await Promise.all([
        import(`${coreUrl}/ffmpeg-core.js`),
        WebAssembly.compileStreaming(fetch(`${coreUrl}/ffmpeg-core.wasm`)),
      ]);
      return coreFactory(createFFmpegCore, module);
    })();
    const core = await (await factory)(options);
    store?.mount(core.FS, storePath);
    return core;
  };
  const runFfmpeg = createFfmpegRunner({ FS, createCore });
  return {
    run_js: runJs,
    async run_ffmpeg(...args) {
      // The store cannot open more files while a command runs
      await store?.fill();
      return runFfmpeg(...args);
    },
  };
}
