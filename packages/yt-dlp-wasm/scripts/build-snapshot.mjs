// Writes dist/snapshot.bin, which lets a start skip installing and importing yt-dlp.
// Run it after build-wheel.mjs. The file is gzipped, but a .gz name would make some servers
// send Content-Encoding, and browsers would then decompress it too early.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { loadPyodide } from 'pyodide';
import { installYtDlp } from '../src/dependencies.mjs';
import { createHost } from '../src/host-node.mjs';
import { packSnapshot, writeFiles } from '../src/snapshot.mjs';

const DIST = new URL('../dist/', import.meta.url);

function readTree(FS, dir) {
  return FS.readdir(dir).filter((name) => !['.', '..', '__pycache__'].includes(name)).flatMap((name) => {
    const path = `${dir}/${name}`;
    return FS.isDir(FS.stat(path).mode) ? readTree(FS, path) : [[path, FS.readFile(path)]];
  });
}

// Freed memory keeps its old contents, which would take up about a fifth of the compressed snapshot
function clearFreeMemory(module) {
  const MAX_BLOCK = 1 << 20;
  const top = module._malloc(MAX_BLOCK);
  const blocks = [top];
  for (let size = MAX_BLOCK; size >= 32; size /= 2) {
    for (;;) {
      const block = module._malloc(size);
      blocks.push(block);
      // Memory above this was never used
      if (!block || block > top) break;
      module.HEAPU8.fill(0, block, block + size);
    }
  }
  blocks.forEach((block) => module._free(block));
}

// Installing leaves JS objects behind, so a second Pyodide makes the snapshot
const installed = await loadPyodide();
const { wheel } = JSON.parse(fs.readFileSync(new URL('wheel.json', DIST), 'utf8'));
installed.FS.mkdirTree('/dist');
installed.mountNodeFS('/dist', fileURLToPath(DIST));
await installYtDlp(installed, `emfs:/dist/${wheel}`);
const files = readTree(installed.FS, installed.runPython('import site; site.getsitepackages()[0]'));

const { run_ffmpeg: runFfmpeg } = createHost({ FS: installed.FS });
const versions = {};
for (const program of ['ffmpeg', 'ffprobe']) {
  const { stdout, stderr, code } = await runFfmpeg(program, ['-bsfs'], '/', new Uint8Array());
  if (code) throw new Error(`${program} -bsfs failed: ${Buffer.from(stderr)}`);
  versions[program] = Buffer.concat([stdout, stderr]).toString();
}

const py = await loadPyodide({ _makeSnapshot: true });
writeFiles(py.FS, files);
py.FS.writeFile('/tmp/ffmpeg-versions.json', JSON.stringify(versions));
py.runPython(fs.readFileSync(new URL('prepare-snapshot.py', import.meta.url), 'utf8'));
clearFreeMemory(py._module);
const archive = zlib.gzipSync(packSnapshot(py.makeMemorySnapshot(), files), { level: 9 });
fs.writeFileSync(new URL('snapshot.bin', DIST), archive);
console.log(`Wrote snapshot.bin (${(archive.length / 1e6).toFixed(1)} MB)`);
process.exit(0);
