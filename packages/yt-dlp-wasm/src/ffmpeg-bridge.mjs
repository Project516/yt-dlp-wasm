// Runs ffmpeg and ffprobe on ffmpeg.wasm for `yt_dlp_host.run_ffmpeg`. The core
// has its own filesystem, so each command copies in the files it names, at the
// same paths. Files the command creates are copied back to the Pyodide
// filesystem and every file is removed from the core afterwards. Files in an
// OPFS store (opfs.mjs) are shared instead of copied, in both directions.
// Commands share one core: a dropped core's memory waits for a GC, which does
// not run often enough to stop several of them piling up.

import { shareFile } from './opfs.mjs';

const PROGRAMS = { ffmpeg: 'exec', ffprobe: 'ffprobe' };

// `done` is called with the compiled module so the wasm is compiled once.
export const coreFactory = (createFFmpegCore, module) => (options) => createFFmpegCore({
  ...options,
  instantiateWasm(imports, done) {
    WebAssembly.instantiate(module, imports).then((instance) => done(instance, module));
    return {};
  },
});

function collector() {
  let buffer = new Uint8Array(4096);
  let length = 0;
  return {
    write(byte) {
      if (length === buffer.length) {
        const grown = new Uint8Array(length * 2);
        grown.set(buffer);
        buffer = grown;
      }
      buffer[length++] = byte;
    },
    bytes: () => buffer.subarray(0, length),
  };
}

function resolvePath(cwd, file) {
  const parts = [];
  for (const part of (file.startsWith('/') ? file : `${cwd}/${file}`).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return `/${parts.join('/')}`;
}

const dirname = (file) => file.slice(0, file.lastIndexOf('/')) || '/';

function isFile(FS, path) {
  const { exists, object } = FS.analyzePath(path);
  return exists && FS.isFile(object.mode);
}

function isDir(FS, path) {
  const { exists, object } = FS.analyzePath(path);
  return exists && FS.isDir(object.mode);
}

// MEMFS contents are returned without a copy.
function readBytes(FS, file) {
  const { contents, usedBytes } = FS.lookupPath(file, { follow: true }).node;
  return contents instanceof Uint8Array ? contents.subarray(0, usedBytes) : FS.readFile(file);
}

function* filesIn(FS, dir) {
  for (const name of FS.readdir(dir)) {
    const file = dir === '/' ? `/${name}` : `${dir}/${name}`;
    if (isFile(FS, file)) yield file;
  }
}

// ffmpeg quoting as written by FFmpegPostProcessor._quote_for_ffmpeg
function concatEntries(list, dir) {
  const entries = [];
  for (const line of new TextDecoder().decode(list).split('\n')) {
    const match = /^\s*file\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const name = match[1].replace(/^'|'$/g, '').replaceAll("'\\''", "'");
    entries.push(resolvePath(dir, name.replace(/^file:/, '')));
  }
  return entries;
}

export function createFfmpegRunner({ FS: pyFS, createCore }) {
  let io;
  let shared;
  let released = false;
  async function run(program, args, cwd, stdin) {
    const out = collector();
    const err = collector();
    let stdinPos = 0;
    io = {
      stdin: () => (stdinPos < stdin.length ? stdin[stdinPos++] : null),
      stdout: (byte) => out.write(byte & 0xff),
      stderr: (byte) => err.write(byte & 0xff),
    };
    shared ??= createCore({
      stdin: () => io.stdin(),
      stdout: (byte) => io.stdout(byte),
      stderr: (byte) => io.stderr(byte),
    });
    const core = await shared.catch((error) => {
      shared = undefined;
      throw error;
    });
    const coreFS = core.FS;
    const dirs = new Set();
    const copied = new Map();

    const mirrorDir = (dir) => {
      if (dirs.has(dir)) return;
      if (dir !== '/') coreFS.mkdirTree(dir);
      dirs.add(dir);
    };
    const copyIn = (file) => {
      if (copied.has(file) || !isFile(pyFS, file)) return false;
      mirrorDir(dirname(file));
      const { opfs } = pyFS.lookupPath(file, { follow: true }).node;
      if (opfs) {
        shareFile(coreFS, file, opfs);
        copied.set(file, {});
        return true;
      }
      coreFS.writeFile(file, readBytes(pyFS, file), { canOwn: true });
      const { contents, usedBytes } = coreFS.lookupPath(file).node;
      copied.set(file, { contents, usedBytes });
      return true;
    };

    mirrorDir(cwd);
    coreFS.chdir(cwd);
    // `-f concat` applies to the next `-i`
    let inputFormat;
    for (const [i, arg] of args.entries()) {
      if (arg === '-f') inputFormat = args[i + 1];
      if (arg.startsWith('-')) continue;
      const isConcatList = args[i - 1] === '-i' && inputFormat === 'concat';
      if (args[i - 1] === '-i') inputFormat = undefined;
      const file = resolvePath(cwd, arg.replace(/^file:/, ''));
      if (copyIn(file)) {
        if (isConcatList) concatEntries(readBytes(pyFS, file), dirname(file)).forEach(copyIn);
      } else if (isDir(pyFS, dirname(file))) {
        mirrorDir(dirname(file));
      }
    }

    let code;
    try {
      code = await core[PROGRAMS[program]](...args);
    } catch (error) {
      for (const byte of new TextEncoder().encode(`${error}\n`)) err.write(byte);
      code = 1;
      // A trap can leave the core's memory in any state.
      shared = undefined;
    } finally {
      core.reset();
      // An open stream would keep its file in the store
      for (const stream of coreFS.streams) if (stream?.node?.opfs) coreFS.close(stream);
    }

    try {
      for (const dir of dirs) {
        for (const file of filesIn(coreFS, dir)) {
          const node = coreFS.lookupPath(file).node;
          if (node.opfs) {
            if (isFile(pyFS, file)) {
              if (pyFS.lookupPath(file, { follow: true }).node.opfs === node.opfs) continue;
              pyFS.unlink(file);
            }
            shareFile(pyFS, file, node.opfs);
            continue;
          }
          const before = copied.get(file);
          if (before?.contents === node.contents && before.usedBytes === node.usedBytes) continue;
          pyFS.writeFile(file, node.contents?.subarray(0, node.usedBytes) ?? new Uint8Array(0), { canOwn: true });
        }
      }
    } finally {
      try {
        for (const dir of dirs) {
          for (const file of filesIn(coreFS, dir)) coreFS.unlink(file);
        }
      } catch (error) {
        // A file left behind would look like output of the next command.
        shared = undefined;
        throw error;
      }
    }
    if (released) shared = undefined;
    return { stdout: out.bytes(), stderr: err.bytes(), code: code < 0 ? 1 : code };
  }
  // Frees the core. A command that still runs after this gets a core of its own.
  run.release = () => {
    released = true;
    shared = undefined;
  };
  return run;
}
