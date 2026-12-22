import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createYtDlp, YtDlpError } from '../src/node.mjs';
import { FIXTURES, startHlsServer, startMediaServer } from './servers.mjs';

describe('yt-dlp-wasm in Node.js', () => {
  let media;
  let ytdlp;
  let outputDir;
  const logs = [];

  before(async () => {
    media = await startMediaServer();
    outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-dlp-wasm-'));
    ytdlp = await createYtDlp({ onLog: (line, stream) => logs.push({ line, stream }) });
  });

  after(async () => {
    await ytdlp?.close();
    await media.close();
    fs.rmSync(outputDir, { recursive: true, force: true });
  });

  test('run returns the exit code', async () => {
    assert.equal(await ytdlp.run(['--version']), 0);
    assert.match(logs.find(({ stream }) => stream === 'stdout').line, /^\d{4}\.\d{2}\.\d{2}/);
    assert.notEqual(await ytdlp.run(['--no-such-option']), 0);
  });

  test('extractInfo returns the info dict', async () => {
    const info = await ytdlp.extractInfo(`${media.url}/tiny.mp4`);
    assert.equal(info.id, 'tiny');
    assert.equal(info.ext, 'mp4');
    assert.equal(info.formats.length, 1);
  });

  test('download writes the file and reports progress', async () => {
    const events = [];
    const files = await ytdlp.download(`${media.url}/tiny.mp4`, { outtmpl: 'tiny.%(ext)s' }, { outputDir, onProgress: (event) => events.push(event) });
    assert.equal(files.length, 1);
    const [file] = files;
    assert.equal(file.name, 'tiny.mp4');
    assert.equal(file.mimeType, 'video/mp4');
    assert.equal(file.path, path.join(outputDir, 'tiny.mp4'));
    assert.deepEqual(fs.readFileSync(file.path), fs.readFileSync(path.join(FIXTURES, 'tiny.mp4')));
    const finished = events.find((event) => event.type === 'download' && event.status === 'finished');
    assert.equal(finished.downloadedBytes, file.size);
  });

  test('download takes an info dict from extractInfo', async () => {
    const info = await ytdlp.extractInfo(`${media.url}/tiny.mp4`);
    const files = await ytdlp.download(info, { outtmpl: 'from-info.%(ext)s' }, { outputDir });
    assert.deepEqual(files.map(({ name }) => name), ['from-info.mp4']);
    assert.deepEqual(fs.readFileSync(files[0].path), fs.readFileSync(path.join(FIXTURES, 'tiny.mp4')));
  });

  test('download runs postprocessors on ffmpeg.wasm', async () => {
    const events = [];
    const files = await ytdlp.download(`${media.url}/tiny.mp4`, {
      outtmpl: 'audio.%(ext)s',
      postprocessors: [{ key: 'FFmpegExtractAudio', preferredcodec: 'm4a' }],
    }, { outputDir, onProgress: (event) => events.push(event) });
    assert.deepEqual(files.map(({ name }) => name), ['audio.m4a']);
    const finished = events.filter((event) => event.type === 'postprocessor' && event.status === 'finished');
    assert.deepEqual(finished.map(({ postprocessor }) => postprocessor), ['ExtractAudio', 'MoveFiles']);
    assert.ok(fs.statSync(files[0].path).size > 0);
  });

  test('a throwing progress handler does not abort the download', async () => {
    const files = await ytdlp.download(`${media.url}/tiny.mp4`, { outtmpl: 'handler.%(ext)s' }, {
      outputDir,
      onProgress: () => { throw new Error('handler bug'); },
    });
    assert.deepEqual(files.map(({ name }) => name), ['handler.mp4']);
  });

  test('download fetches fragments at the same time', async () => {
    const segments = Array.from({ length: 12 }, (_, i) => Buffer.alloc(200_000 + i, i));
    const hls = await startHlsServer(segments);
    try {
      const downloaded = [];
      const [file] = await ytdlp.download(`${hls.url}/stream.m3u8`, {
        outtmpl: 'fragments.%(ext)s', fixup: 'never', concurrent_fragment_downloads: 4,
      }, { outputDir, onProgress: (event) => event.type === 'download' && downloaded.push(event.downloadedBytes) });
      assert.deepEqual(fs.readFileSync(file.path), Buffer.concat(segments));
      assert.equal(hls.stats.peak, 4);
      assert.deepEqual(downloaded, downloaded.toSorted((a, b) => a - b));
      assert.equal(downloaded.at(-1), file.size);
    } finally {
      await hls.close();
    }
  });

  test('download refuses an absolute template outside outputDir', async () => {
    await assert.rejects(
      ytdlp.download(`${media.url}/tiny.mp4`, { outtmpl: '/somewhere/else/%(title)s.%(ext)s' }, { outputDir }),
      /outside outputDir/);
    await assert.rejects(
      ytdlp.download(`${media.url}/tiny.mp4`, { paths: { temp: '/somewhere/else' } }, { outputDir }),
      /outside outputDir/);
    const files = await ytdlp.download(`${media.url}/tiny.mp4`, { outtmpl: path.join(outputDir, 'abs.%(ext)s') }, { outputDir });
    assert.deepEqual(files.map(({ name }) => name), ['abs.mp4']);
  });

  test('a failed download rejects with YtDlpError', async () => {
    await assert.rejects(ytdlp.download(`${media.url}/missing.mp4`, {}, { outputDir }), (error) => {
      assert.ok(error instanceof YtDlpError);
      assert.equal(error.type, 'DownloadError');
      return true;
    });
  });

  test('cacheDir holds the cache on disk', async () => {
    const cacheDir = path.join(outputDir, 'cache');
    const entry = path.join(cacheDir, 'yt-dlp/section/key.json');
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, '{}');
    const other = await createYtDlp({ cacheDir });
    assert.equal(await other.run(['--rm-cache-dir']), 0);
    await other.close();
    assert.ok(!fs.existsSync(entry));
    assert.ok(fs.existsSync(cacheDir));
  });

  test('a closed instance rejects new calls', async () => {
    const other = await createYtDlp();
    await other.close();
    await assert.rejects(other.run(['--version']), /closed/);
  });
});
