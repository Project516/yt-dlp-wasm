#!/usr/bin/env node
// `yt-dlp-wasm [yt-dlp args]` acts like `yt-dlp [args]`, on Pyodide.
// The current directory is mounted at its real path. Files written elsewhere stay in memory,
// except yt-dlp's cache.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createYtDlp } from '../src/node.mjs';

let cacheDir = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'yt-dlp-wasm');
try {
  fs.mkdirSync(cacheDir, { recursive: true });
} catch {
  // A read-only home directory. The cache stays in memory.
  cacheDir = undefined;
}

const ytdlp = await createYtDlp({ env: { ...process.env }, cacheDir });
process.exit(await ytdlp.run(process.argv.slice(2)));
