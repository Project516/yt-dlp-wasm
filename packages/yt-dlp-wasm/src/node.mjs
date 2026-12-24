// The Node.js entry. Runs Pyodide in this process.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { assertCookies } from './cookies.mjs';
import { installYtDlp } from './dependencies.mjs';
import { createEngine } from './engine.mjs';
import { createHost } from './host-node.mjs';
import { assertJspi } from './jspi.mjs';
import { mimeTypeOf } from './mime.mjs';
import { loadSnapshot } from './snapshot.mjs';

export { YtDlpError } from './errors.mjs';
// Browser only, and here so shared code can import it
export async function removeLeftovers() {}

const DIST = new URL('../dist/', import.meta.url);
const WHEEL_MOUNT = '/yt-dlp-wasm-dist';
const CACHE_MOUNT = '/.yt-dlp-wasm/cache';

async function readDist(name) {
  try {
    return await fs.readFile(new URL(name, DIST));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`dist/${name} is missing. Run \`pnpm build\` in packages/yt-dlp-wasm.`);
  }
}

async function startFromSnapshot(options) {
  const [{ loadPyodide }, { default: createModule }, archive] = await Promise.all([
    import('pyodide'),
    import('pyodide/pyodide.asm.mjs'),
    readDist('snapshot.bin').then(promisify(zlib.gunzip)),
  ]);
  return loadSnapshot({ archive, loadPyodide, createModule, ...options });
}

async function startFromWheel(options) {
  const { loadPyodide } = await import('pyodide');
  const py = await loadPyodide(options);
  const { wheel } = JSON.parse(await readDist('wheel.json'));
  py.FS.mkdirTree(WHEEL_MOUNT);
  py.mountNodeFS(WHEEL_MOUNT, fileURLToPath(DIST));
  await installYtDlp(py, `emfs:${WHEEL_MOUNT}/${wheel}`);
  return py;
}

const isInside = (dir, parent) => dir === parent || dir.startsWith(parent + path.sep);

// Only outputDir is mounted, so a file yt-dlp writes elsewhere would stay in Pyodide's memory
function assertInside(home, { outtmpl, paths = {} }) {
  const templates = typeof outtmpl === 'object' && outtmpl !== null ? Object.values(outtmpl) : [outtmpl];
  const targets = [...templates, ...Object.entries(paths).filter(([key]) => key !== 'home').map(([, value]) => value)];
  for (const target of targets) {
    if (typeof target !== 'string' || !path.isAbsolute(target)) continue;
    // The fixed part of the template, up to the first field
    const fixed = path.dirname(target.split('%(')[0] + 'x');
    if (fixed !== home && !fixed.startsWith(home + path.sep)) {
      throw new TypeError(`${target} is outside outputDir (${home}); use a relative template or a path inside it`);
    }
  }
}

export async function createYtDlp(options = {}) {
  assertJspi();
  const { corsProxy, corsProxyKey, cookies, pyodideIndexURL, cacheDir, onLog, env = {} } = options;
  assertCookies(cookies);
  const pyodideOptions = {
    ...(onLog && {
      stdout: (line) => onLog(line, 'stdout'),
      stderr: (line) => onLog(line, 'stderr'),
    }),
    env: {
      ...env,
      ...(cacheDir && { XDG_CACHE_HOME: CACHE_MOUNT }),
      ...(corsProxy && { YTDLP_CORS_PROXY: corsProxy }),
      ...(corsProxyKey && { YTDLP_CORS_PROXY_KEY: corsProxyKey }),
    },
  };
  // A snapshot works only with the Pyodide build that made it
  const py = pyodideIndexURL
    ? await startFromWheel({ ...pyodideOptions, indexURL: pyodideIndexURL })
    : await startFromSnapshot(pyodideOptions);
  if (cacheDir) {
    await fs.mkdir(cacheDir, { recursive: true });
    py.FS.mkdirTree(CACHE_MOUNT);
    py.mountNodeFS(CACHE_MOUNT, path.resolve(cacheDir));
  }

  let host;
  const engine = await createEngine({
    py,
    createHost: (hostOptions) => (host = createHost(hostOptions)),
    cookies,
  });

  // Files written by Python land on the real filesystem through a mount at the same path
  const mounted = [];
  function mount(dir) {
    if (mounted.some((parent) => isInside(dir, parent))) return;
    py.FS.mkdirTree(dir);
    py.mountNodeFS(dir, dir);
    mounted.push(dir);
  }

  let closed = false;
  function call(request, onEvent) {
    if (closed) return Promise.reject(new Error('This yt-dlp instance is closed'));
    return engine.call(request, onEvent);
  }

  return {
    run(args) {
      const cwd = process.cwd();
      mount(cwd);
      return call({ op: 'run', argv: args, cwd });
    },
    extractInfo: (url, ytdlOptions = {}) => call({ op: 'extractInfo', url, options: ytdlOptions }),
    async download(url, ytdlOptions = {}, { onProgress, outputDir = process.cwd() } = {}) {
      const home = path.resolve(outputDir);
      assertInside(home, ytdlOptions);
      await fs.mkdir(home, { recursive: true });
      mount(home);
      const paths = await call({ op: 'download', url, options: ytdlOptions, home }, onProgress);
      return Promise.all(paths.map(async (file) => ({
        name: path.basename(file),
        path: file,
        size: (await fs.stat(file)).size,
        mimeType: mimeTypeOf(file),
      })));
    },
    async close() {
      closed = true;
      await engine.idle();
      host.run_ffmpeg.release();
    },
    // Python cannot be interrupted in process. This stops accepting calls.
    terminate() {
      closed = true;
      host.run_ffmpeg.release();
    },
  };
}
