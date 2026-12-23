import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { createProxies } from '../test-harness/test-host.mjs';
import { FIXTURES, PACKAGE_ROOT, cookiesFor, startMediaServer, startSiteServer } from '../test/servers.mjs';

const REPO_ROOT = path.resolve(PACKAGE_ROOT, '../..');
const fixtureBytes = (name) => [...fs.readFileSync(path.join(FIXTURES, name))];
const FTYP = [102, 116, 121, 112];

async function openPage(browser, site, options = {}) {
  const page = await browser.newPage();
  page.on('pageerror', (error) => console.log(`page error: ${error.message}`));
  await page.goto(`${site.url}/test-browser/page.html`);
  await page.evaluate(async (options) => {
    const { createYtDlp } = await import('/src/browser.mjs');
    window.logs = [];
    window.ytdlp = await createYtDlp({ ...options, onLog: (line, stream) => window.logs.push([stream, line]) });
  }, options);
  return page;
}

// Runs download() in the page and returns files with their bytes as plain arrays
const download = (page, url, options) => page.evaluate(async ([url, options]) => {
  const events = [];
  const files = await window.ytdlp.download(url, options, { onProgress: (event) => events.push(event) });
  return { events, files: files.map(({ name, mimeType, data }) => ({ name, mimeType, bytes: Array.from(data) })) };
}, [url, options]);

test.describe('a media host that allows CORS', () => {
  test.describe.configure({ mode: 'serial' });
  let site;
  let media;
  let page;

  test.beforeAll(async ({ browser }) => {
    [site, media] = await Promise.all([startSiteServer(), startMediaServer({ cors: true })]);
    page = await openPage(browser, site);
  });

  test.afterAll(async () => {
    await page?.evaluate(() => window.ytdlp.close());
    await page?.close();
    await Promise.all([site?.close(), media?.close()]);
  });

  test('run returns the exit code and logs to onLog', async () => {
    expect(await page.evaluate(() => window.ytdlp.run(['--version']))).toBe(0);
    const logs = await page.evaluate(() => window.logs);
    expect(logs.some(([stream, line]) => stream === 'stdout' && /^\d{4}\.\d{2}\.\d{2}/.test(line))).toBe(true);
  });

  test('extractInfo returns the info dict', async () => {
    const info = await page.evaluate((url) => window.ytdlp.extractInfo(url), `${media.url}/tiny.mp4`);
    expect(info).toMatchObject({ id: 'tiny', ext: 'mp4' });
  });

  test('download returns the file and reports progress', async () => {
    const { events, files } = await download(page, `${media.url}/tiny.mp4`, { outtmpl: 'out.%(ext)s' });
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'out.mp4', mimeType: 'video/mp4' });
    expect(files[0].bytes).toEqual(fixtureBytes('tiny.mp4'));
    expect(events.some((event) => event.type === 'download' && event.status === 'finished')).toBe(true);
  });

  test('download runs ffmpeg.wasm to extract audio', async () => {
    const { events, files } = await download(page, `${media.url}/tiny.mp4`, {
      outtmpl: 'audio.%(ext)s',
      postprocessors: [{ key: 'FFmpegExtractAudio', preferredcodec: 'm4a' }],
    });
    expect(files.map(({ name }) => name)).toEqual(['audio.m4a']);
    expect(files[0].mimeType).toBe('audio/mp4');
    expect(files[0].bytes.slice(4, 8)).toEqual(FTYP);
    expect(events.some((event) => event.type === 'postprocessor' && event.postprocessor === 'ExtractAudio' && event.status === 'finished')).toBe(true);
  });

  test('a failed download rejects with the yt-dlp error', async () => {
    const error = await page.evaluate((url) => window.ytdlp.download(url).then(() => null, ({ name, type, message }) => ({ name, type, message })), `${media.url}/missing.mp4`);
    expect(error).toMatchObject({ name: 'YtDlpError', type: 'DownloadError' });
    expect(error.message).toContain('404');
  });

  test('the JS host runs scripts in a nested worker without network access', async () => {
    const runJs = (script) => page.evaluate((script) => new Promise((resolve, reject) => {
      const worker = new Worker('/test-browser/host-worker.mjs', { type: 'module' });
      worker.onmessage = ({ data }) => resolve(data);
      worker.onerror = (event) => reject(new Error(event.message));
      worker.postMessage(script);
    }), script);
    expect(await runJs('console.log(6 * 7)')).toBe('42\n');
    expect(await runJs("console.log([fetch, XMLHttpRequest, WebSocket].map((v) => typeof v).join(' '))"))
      .toBe('undefined undefined undefined\n');
  });
});

test.describe('a media host without CORS, through the proxy', () => {
  let site;
  let media;
  let proxies;
  let proxy;
  let page;

  test.beforeAll(async ({ browser }) => {
    [site, media] = await Promise.all([startSiteServer(), startMediaServer()]);
    proxies = createProxies(REPO_ROOT);
    proxy = await proxies.start(JSON.stringify({ ALLOWED_ORIGINS: site.url }), null);
    page = await openPage(browser, site, { corsProxy: `http://127.0.0.1:${proxy.port}/` });
  });

  test.afterAll(async () => {
    await page?.evaluate(() => window.ytdlp.close());
    await page?.close();
    if (proxy) await proxies.stop(proxy.id);
    await Promise.all([site?.close(), media?.close()]);
  });

  test('download goes through the proxy', async () => {
    const { files } = await download(page, `${media.url}/tiny.m4a`, { outtmpl: 'song.%(ext)s' });
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ name: 'song.m4a', mimeType: 'audio/mp4' });
    expect(files[0].bytes).toEqual(fixtureBytes('tiny.m4a'));
  });

  test('the cookies option reaches the media host through the proxy', async ({ browser }) => {
    const cookiePage = await openPage(browser, site, {
      corsProxy: `http://127.0.0.1:${proxy.port}/`,
      cookies: cookiesFor('127.0.0.1', 'session', 'abc'),
    });
    try {
      media.cookies.length = 0;
      const { files } = await download(cookiePage, `${media.url}/tiny.m4a`, { outtmpl: 'song.%(ext)s' });
      expect(files.map(({ name }) => name)).toEqual(['song.m4a']);
      expect(media.cookies.length).toBeGreaterThan(0);
      expect(media.cookies.every((header) => header === 'session=abc')).toBe(true);
    } finally {
      await cookiePage.evaluate(() => window.ytdlp.close());
      await cookiePage.close();
    }
  });
});

test.describe('storage: opfs', () => {
  let site;
  let media;
  let context;

  // Two formats, so yt-dlp downloads both and merges them with ffmpeg
  const mergeInfo = () => ({
    id: 'tiny',
    title: 'tiny',
    extractor: 'test',
    extractor_key: 'Test',
    webpage_url: `${media.url}/tiny.mp4`,
    formats: [
      { format_id: 'v', url: `${media.url}/tiny.mp4`, ext: 'mp4', vcodec: 'h264', acodec: 'none' },
      { format_id: 'a', url: `${media.url}/tiny.m4a`, ext: 'm4a', vcodec: 'none', acodec: 'aac' },
    ],
  });
  const MERGE = { format: 'v+a', outtmpl: 'merged.%(ext)s' };

  // Keeps the results in window.files and returns what can leave the page
  const downloadStored = (page, url, options) => page.evaluate(async ([url, options]) => {
    window.files = await window.ytdlp.download(url, options);
    return Promise.all(window.files.map(async ({ name, mimeType, file }) => ({
      name, mimeType, fileName: file.name, fileType: file.type, bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
    })));
  }, [url, options]);

  // The files of each instance, by folder
  const folders = (page) => page.evaluate(async () => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('yt-dlp-wasm', { create: true });
    const found = {};
    for await (const [id, folder] of root.entries()) {
      const sizes = [];
      try {
        for await (const entry of folder.values()) sizes.push((await entry.getFile()).size);
        found[id] = sizes;
      } catch (error) {
        // The library deleted it in the meantime
        if (error.name !== 'NotFoundError') throw error;
      }
    }
    return found;
  });

  test.beforeAll(async () => {
    [site, media] = await Promise.all([startSiteServer(), startMediaServer({ cors: true })]);
  });
  test.beforeEach(async ({ browser }) => { context = await browser.newContext(); });
  test.afterEach(() => context?.close());
  test.afterAll(() => Promise.all([site?.close(), media?.close()]));

  test('a merge gives the same file as in memory, and it stays readable after close', async ({ browser }) => {
    const memoryPage = await openPage(browser, site);
    const { files: [expected] } = await download(memoryPage, mergeInfo(), MERGE);
    await memoryPage.close();

    // The page ignores an error that follows a result, so collect what the worker sends
    await context.addInitScript(() => {
      window.messages = [];
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', ({ data }) => window.messages.push(data));
        }
      };
    });
    const page = await openPage(context, site, { storage: 'opfs' });
    const files = await downloadStored(page, mergeInfo(), MERGE);
    expect(files).toEqual([{ ...expected, fileName: expected.name, fileType: expected.mimeType }]);
    const sizes = Object.values(await folders(page)).flat().filter((size) => size);
    expect(sizes).toEqual([expected.bytes.length]);

    await page.evaluate(() => window.ytdlp.close());
    expect(await page.evaluate(() => window.messages.filter(({ type }) => type === 'error'))).toEqual([]);
    expect(await page.evaluate(async () => (await window.files[0].file.arrayBuffer()).byteLength)).toBe(expected.bytes.length);
    await page.evaluate(() => Promise.all([window.files[0].remove(), window.files[0].remove()]));
    await expect.poll(() => folders(page)).toEqual({});
  });

  test('files made faster than the store can open them are all returned', async () => {
    const page = await openPage(context, site, { storage: 'opfs' });
    // yt-dlp writes these without waiting on anything, so the store cannot open more files between them
    const languages = Array.from({ length: 12 }, (_, i) => `x${i}`);
    const text = (language) => `WEBVTT\n\n00:00.000 --> 00:01.000\n${language}\n`;
    const files = await downloadStored(page, {
      ...mergeInfo(),
      subtitles: Object.fromEntries(languages.map((language) => [language, [{ ext: 'vtt', data: text(language) }]])),
    }, { ...MERGE, writesubtitles: true, subtitleslangs: ['all'] });
    const subtitles = files.filter(({ name }) => name.endsWith('.vtt'));
    expect(files).toHaveLength(13);
    expect(Object.fromEntries(subtitles.map(({ name, bytes }) => [name, String.fromCharCode(...bytes)])))
      .toEqual(Object.fromEntries(languages.map((language) => [`merged.${language}.vtt`, text(language)])));
  });

  test('a new instance deletes the files of a closed page and leaves an open one alone', async () => {
    const closed = await openPage(context, site, { storage: 'opfs' });
    await downloadStored(closed, `${media.url}/tiny.mp4`);
    const [closedId] = Object.keys(await folders(closed));
    const open = await openPage(context, site, { storage: 'opfs' });
    await downloadStored(open, `${media.url}/tiny.m4a`);
    expect(Object.keys(await folders(open))).toHaveLength(2);
    await closed.close();

    const page = await openPage(context, site, { storage: 'opfs' });
    await expect.poll(async () => Object.keys(await folders(page))).not.toContain(closedId);
    expect(await open.evaluate(async () => (await window.files[0].file.arrayBuffer()).byteLength)).toBe(fixtureBytes('tiny.m4a').length);
  });

  test('terminate deletes the files of an unfinished download', async () => {
    const page = await openPage(context, site, { storage: 'opfs' });
    const message = await page.evaluate((url) => new Promise((resolve) => {
      window.ytdlp.download(url, {}, { onProgress: () => window.ytdlp.terminate() }).then(() => resolve('finished'), (error) => resolve(error.message));
    }), `${media.url}/tiny.mp4`);
    expect(message).toContain('terminated');
    await expect.poll(() => folders(page)).toEqual({});
  });

  test('downloads stay in memory when the browser refuses OPFS', async () => {
    await context.addInitScript(() => {
      navigator.storage.getDirectory = () => Promise.reject(new DOMException('refused', 'SecurityError'));
    });
    const page = await openPage(context, site, { storage: 'opfs' });
    const [file] = await downloadStored(page, `${media.url}/tiny.mp4`, { outtmpl: 'out.%(ext)s' });
    expect(file).toMatchObject({ name: 'out.mp4', fileName: 'out.mp4', fileType: 'video/mp4' });
    expect(file.bytes).toEqual(fixtureBytes('tiny.mp4'));
    await page.evaluate(() => window.files[0].remove());
  });

  test('a full quota has its own error, and the instance works after it', async () => {
    const page = await openPage(context, site, { storage: 'opfs' });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.url, quotaSize: 4000 });
    const error = await page.evaluate((url) => window.ytdlp.download(url).then(() => null, ({ name, type, message }) => ({ name, type, message })), `${media.url}/tiny.mp4`);
    expect(error).toMatchObject({ name: 'YtDlpError', type: 'QuotaExceededError' });
    await cdp.send('Storage.overrideQuotaForOrigin', { origin: site.url });
    const [file] = await downloadStored(page, `${media.url}/tiny.mp4`);
    expect(file.bytes).toEqual(fixtureBytes('tiny.mp4'));
  });
});

test('wheelURL starts from the wheel', async ({ browser }) => {
  const site = await startSiteServer();
  const { wheel } = JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, 'dist/wheel.json'), 'utf8'));
  const page = await openPage(browser, site, { wheelURL: `/dist/${wheel}` });
  await page.evaluate(() => window.ytdlp.run(['-v']));
  // The snapshot leaves brotli out
  expect((await page.evaluate(() => window.logs)).join('\n')).toMatch(/Optional libraries: .*brotli/);
  await page.evaluate(() => window.ytdlp.close());
  await page.close();
  await site.close();
});

test('createYtDlp names the supported browsers when JSPI is missing', async ({ browser }) => {
  const site = await startSiteServer();
  const page = await browser.newPage();
  await page.addInitScript(() => { WebAssembly.Suspending = undefined; });
  await page.goto(`${site.url}/test-browser/page.html`);
  const message = await page.evaluate(async () => {
    const { createYtDlp } = await import('/src/browser.mjs');
    return createYtDlp().then(() => null, (error) => error.message);
  });
  expect(message).toContain('Chrome 137');
  expect(message).toContain('Firefox 153');
  expect(message).toContain('Safari 27');
  await page.close();
  await site.close();
});
