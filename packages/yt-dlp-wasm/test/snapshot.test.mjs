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

const archive = zlib.gunzipSync(fs.readFileSync(new URL('../dist/snapshot.bin.gz', import.meta.url)));
const start = (env) => loadSnapshot({ archive, loadPyodide, createModule, env });
const python = async (py, code) => JSON.parse(await py.runPythonAsync(`import json\n${code}`));

test('a start from the snapshot does not repeat state from the build', async () => {
  process.env.TZ = 'Asia/Tokyo';
  const first = await start({ ONLY_FIRST: 'yes' });
  const second = await start();
  const state = `
import os, random, sys, time
from yt_dlp.globals import LAZY_EXTRACTORS, all_plugins_loaded
json.dumps({
    'random': random.random(), 'zone': time.strftime('%z %Z', time.localtime()), 'env': os.environ.get('ONLY_FIRST'), 'noPlugins': os.environ.get('YTDLP_NO_PLUGINS'),
    'imported': 'yt_dlp.YoutubeDL' in sys.modules, 'lazy': LAZY_EXTRACTORS.value, 'pluginsLoaded': all_plugins_loaded.value,
})`;
  const [a, b] = [await python(first, state), await python(second, state)];
  assert.notEqual(a.random, b.random);
  assert.equal(a.zone, '+0900 UTC+0900');
  assert.equal(a.env, 'yes');
  assert.equal(b.env, null);
  for (const { imported, lazy, pluginsLoaded, noPlugins } of [a, b]) {
    assert.deepEqual({ imported, lazy, pluginsLoaded, noPlugins }, { imported: true, lazy: true, pluginsLoaded: false, noPlugins: null });
  }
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
  assert.equal(await ytdlp.run(['--version']), 0);
  assert.match(logs.join('\n'), /^\d{4}\.\d{2}\.\d{2}/m);
  await ytdlp.close();
});
