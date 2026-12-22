import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const DIST = new URL('../dist/', import.meta.url);

test('the wheel has lazy extractors, so a start does not import every extractor', () => {
  const { wheel } = JSON.parse(fs.readFileSync(new URL('wheel.json', DIST), 'utf8'));
  // Zip files store the names of their entries uncompressed
  assert.ok(fs.readFileSync(new URL(wheel, DIST)).includes('yt_dlp/extractor/lazy_extractors.py'));
});
