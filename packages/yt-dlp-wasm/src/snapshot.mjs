// Starts Pyodide from a copy of its memory taken after yt-dlp was imported.
// scripts/build-snapshot.mjs writes the archive: the header's length as a uint32, the header
// as JSON { memory, files: [[path, length], ...] }, the memory, then the contents of the files.

const HEADER_ALIGNMENT = 16;

// The memory still holds what these had when the snapshot was built
const REFRESH = `
import json, os, random
from yt_dlp.utils.networking import random_user_agent, std_headers
os.environ.update(json.loads(_snapshot_env))
del _snapshot_env
random.seed()
std_headers['User-Agent'] = random_user_agent()
`;

// C's tzset() works once, and that was during the build. This is the call it makes.
function refreshTimeZone({ HEAPU32, __tzset_js, _timezone, _daylight, _tzname }) {
  const names = _tzname / 4;
  __tzset_js(_timezone, _daylight, HEAPU32[names], HEAPU32[names + 1]);
}

export function writeFiles(FS, files) {
  const dirs = new Set();
  for (const [path, contents] of files) {
    const dir = path.slice(0, path.lastIndexOf('/'));
    if (!dirs.has(dir)) FS.mkdirTree(dir);
    dirs.add(dir);
    FS.writeFile(path, contents, { canOwn: true });
  }
}

export function packSnapshot(memory, files) {
  const header = new TextEncoder().encode(JSON.stringify({
    memory: memory.length,
    files: files.map(([path, contents]) => [path, contents.length]),
  }));
  const start = Math.ceil((4 + header.length) / HEADER_ALIGNMENT) * HEADER_ALIGNMENT;
  const archive = new Uint8Array(files.reduce((size, [, contents]) => size + contents.length, start + memory.length));
  // Spaces after the header are valid JSON
  archive.fill(0x20, 4, start);
  new DataView(archive.buffer).setUint32(0, start - 4, true);
  archive.set(header, 4);
  archive.set(memory, start);
  let offset = start + memory.length;
  for (const [, contents] of files) {
    archive.set(contents, offset);
    offset += contents.length;
  }
  return archive;
}

function unpackSnapshot(archive) {
  const start = 4 + new DataView(archive.buffer, archive.byteOffset).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(archive.subarray(4, start)));
  const memory = archive.subarray(start, start + header.memory);
  // A copy, so the files do not keep the memory's part of the archive alive.
  // `slice` would not copy a Node.js Buffer.
  const contents = new Uint8Array(archive.subarray(start + header.memory));
  let offset = 0;
  const files = header.files.map(([path, length]) => [path, contents.subarray(offset, offset += length)]);
  return { memory, files };
}

// `createModule` is the default export of pyodide.asm.mjs. The other options go to `loadPyodide`.
export async function loadSnapshot({ archive, loadPyodide, createModule, env = {}, ...options }) {
  const { memory, files } = unpackSnapshot(archive);
  const py = await loadPyodide({
    ...options,
    _loadSnapshot: memory,
    // Pyodide copies the snapshot into the module's memory without growing it first
    async createPyodideModule(settings) {
      const module = await createModule(settings);
      module.growMemory(settings.INITIAL_MEMORY);
      return module;
    },
  });
  // Pyodide keeps its options, and with them the whole archive
  delete py._api.config._loadSnapshot;
  writeFiles(py.FS, files);
  py.globals.set('_snapshot_env', JSON.stringify(env));
  py.runPython(REFRESH);
  refreshTimeZone(py._module);
  return py;
}
