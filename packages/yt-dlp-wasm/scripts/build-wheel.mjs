// Builds yt-dlp's pure-Python wheel from the repository root into dist/ and
// records its file name in dist/wheel.json for the loaders. Also refreshes src/pins.json.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINS, REQUIREMENTS, generatePins } from './update-pins.mjs';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(packageDir, '../..');
const dist = path.join(packageDir, 'dist');
const lazyExtractors = path.join(repoRoot, 'yt_dlp/extractor/lazy_extractors.py');

// Runs the first command that works
const runFirst = (commands) => commands.some(([command, args]) => {
  const result = spawnSync(command, args, { cwd: repoRoot, stdio: 'inherit' });
  return !result.error && result.status === 0;
});

fs.writeFileSync(PINS, generatePins(fs.readFileSync(REQUIREMENTS, 'utf8')));

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);

// Upstream's PyPI wheel has this module too. Without it, every start imports all the extractors.
const previous = fs.existsSync(lazyExtractors) && fs.readFileSync(lazyExtractors);
let built = false;
try {
  const script = 'devscripts/make_lazy_extractors.py';
  // Prefer uv, which fetches Python and the build backend itself
  built = runFirst([
    ['uv', ['run', '--no-project', 'python', script]],
    ['python3', [script]],
  ]) && runFirst([
    ['uv', ['build', '--wheel', '--out-dir', dist, repoRoot]],
    ['python3', ['-m', 'build', '--wheel', '--outdir', dist, repoRoot]],
  ]);
} finally {
  // Left in the source tree, it would go stale and shadow edits to the extractors
  if (previous) fs.writeFileSync(lazyExtractors, previous);
  else fs.rmSync(lazyExtractors, { force: true });
}
if (!built) {
  console.error('Building the wheel needs `uv`, or `python3` with the `build` package.');
  process.exit(1);
}

// uv drops a catch-all .gitignore here, which would keep npm from packing dist/
fs.rmSync(path.join(dist, '.gitignore'), { force: true });

const wheels = fs.readdirSync(dist).filter((name) => name.endsWith('.whl'));
if (wheels.length !== 1) {
  console.error(`Expected one wheel in ${dist}, found ${wheels.length}.`);
  process.exit(1);
}
fs.writeFileSync(path.join(dist, 'wheel.json'), `${JSON.stringify({ wheel: wheels[0] })}\n`);
console.log(`Wrote ${wheels[0]}`);
