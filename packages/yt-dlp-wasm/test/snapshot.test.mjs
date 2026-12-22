import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { loadPyodide } from 'pyodide';
import createModule from 'pyodide/pyodide.asm.mjs';
import { createYtDlp } from '../src/node.mjs';
import { loadSnapshot } from '../src/snapshot.mjs';

const archive = zlib.gunzipSync(fs.readFileSync(new URL('../dist/snapshot.bin', import.meta.url)));
const start = (env) => loadSnapshot({ archive, loadPyodide, createModule, env });
const python = async (py, code) => JSON.parse(await py.runPythonAsync(`import json\n${code}`));

test('a start from the snapshot does not repeat state from the build', async () => {
  process.env.TZ = 'Asia/Tokyo';
  const first = await start({ ONLY_FIRST: 'yes' });
  const second = await start();
  const state = `
import functools, gc, os, random, sys, time
from yt_dlp.globals import LAZY_EXTRACTORS, all_plugins_loaded
json.dumps({
    'random': random.random(), 'zone': time.strftime('%z %Z', time.localtime()), 'env': os.environ.get('ONLY_FIRST'), 'noPlugins': os.environ.get('YTDLP_NO_PLUGINS'),
    'cached': [f.__qualname__ for f in gc.get_objects() if isinstance(f, functools._lru_cache_wrapper)
        and f.__module__.startswith('yt_dlp.') and f.cache_info().currsize],
    'imported': 'yt_dlp.YoutubeDL' in sys.modules, 'lazy': LAZY_EXTRACTORS.value, 'pluginsLoaded': all_plugins_loaded.value,
})`;
  const [a, b] = [await python(first, state), await python(second, state)];
  assert.notEqual(a.random, b.random);
  assert.equal(a.zone, '+0900 UTC+0900');
  assert.equal(a.env, 'yes');
  assert.equal(b.env, null);
  for (const { cached, imported, lazy, pluginsLoaded, noPlugins } of [a, b]) {
    assert.deepEqual({ cached, imported, lazy, pluginsLoaded, noPlugins }, { cached: [], imported: true, lazy: true, pluginsLoaded: false, noPlugins: null });
  }
});

test('a start from the snapshot does not keep the archive in memory', async () => {
  const py = await start();
  const [site] = py.runPython('import site; site.getsitepackages()').toJs();
  const { contents } = py.FS.lookupPath(`${site}/yt_dlp/__init__.py`).node;
  assert.ok(contents.buffer.byteLength < archive.length / 2);
  assert.equal(py._api.config._loadSnapshot, undefined);
});

test('the native crypto package loads after a start from the snapshot', async () => {
  const py = await start();
  // NIST SP 800-38A F.2.1 and F.2.2, AES-128-CBC
  const result = await python(py, `
import sys
from yt_dlp.aes import aes_cbc_decrypt_bytes
from yt_dlp.dependencies import Cryptodome
before = 'Crypto' in sys.modules
plain = aes_cbc_decrypt_bytes(
    bytes.fromhex('7649abac8119b246cee98e9b12e9197d'),
    bytes.fromhex('2b7e151628aed2a6abf7158809cf4f3c'), bytes(range(16)))
mac = Cryptodome.CMAC.new(bytes(16), b'', Cryptodome.Blowfish).hexdigest()
json.dumps([before, plain.hex(), 'Crypto.Cipher._raw_cbc' in sys.modules or 'Crypto.Cipher._mode_cbc' in sys.modules, len(mac)])`);
  assert.deepEqual(result, [false, '6bc1bee22e409f96e93d7e117393172a', true, 16]);
});

test('picking a format does not load ffmpeg', async () => {
  const py = await start();
  py.registerJsModule('yt_dlp_host', { run_ffmpeg: () => { throw new Error('ffmpeg was loaded'); } });
  const result = await python(py, `
from yt_dlp.postprocessor import FFmpegMergerPP
merger = FFmpegMergerPP()
json.dumps([merger.available, merger.probe_available, merger.can_merge(), merger._features['setts']])`);
  assert.deepEqual(result, [true, true, true, true]);
});

test('another Pyodide starts from the wheel', async () => {
  const pyodideIndexURL = path.dirname(fileURLToPath(import.meta.resolve('pyodide')));
  const logs = [];
  const ytdlp = await createYtDlp({ pyodideIndexURL, onLog: (line) => logs.push(line) });
  await ytdlp.run(['-v']);
  // The snapshot leaves brotli out
  assert.match(logs.join('\n'), /Optional libraries: .*brotli/);
  await ytdlp.close();
});
