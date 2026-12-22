// Checks the fork's own files. Upstream's files are left to upstream's linters.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

const FORK_DIRS = ['packages/', 'apps/', 'scripts/', 'docs/', '.github/sync/', '.github/parity/'];
const FORK_FILES = new Set([
  'AGENTS.md', 'README.md', 'CONTRIBUTING.md', 'Maintainers.md', 'package.json', 'pnpm-workspace.yaml',
  '.github/SECURITY.md',
  '.coderabbit.yaml', '.github/dependabot.yml', '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/workflows/cancel-closed-pr.yml', '.github/workflows/cors-proxy.yml', '.github/workflows/pages.yml',
  '.github/workflows/release-js.yml', '.github/workflows/site-parity.yml', '.github/workflows/sync-release.yml',
  '.github/workflows/upstream-sync.yml', '.github/workflows/wasm.yml',
  'test/conftest_wasm.py', 'test/test_fetch.py', 'test/test_fetch_proxy.py', 'test/test_wasm_executor.py',
  'test/test_wasm_ffmpeg.py', 'test/wasm_helper.py', 'test/test_jsc/test_host_provider.py',
  'yt_dlp/networking/_fetch.py', 'yt_dlp/utils/_wasm.py', 'yt_dlp/extractor/youtube/jsc/_builtin/host.py',
]);
const TEXT = /\.(md|mjs|js|ts|py|sh|ya?ml|toml|json|html|css|txt)$/;
const SKIP = /(^|\/)(LICENSE[^/]*|pnpm-lock\.yaml)$/;

// Names in the master ruleset. A required check that stops reporting blocks every PR.
const REQUIRED_CHECKS = [
  'Check workflows', 'Run zizmor', 'Core test', 'Code check', 'Core tests (Pyodide)',
  'Library tests (Node.js)', 'Library tests (Chromium)', 'Demo tests (Chromium)',
  'Proxy tests (Node.js) (24)', 'Proxy tests (Node.js) (26)', 'Proxy setup (Linux arm64)',
];

const DASH = /[\u2013\u2014]/;
const HISTORY = /\b(used to be|was changed to|before this change)\b/i;
const COMMENT = /(#|\/\/|\/\*|<!--|^\s*\*)(.*)$/;
// Versions live in package.json engines, pyproject.toml, src/jspi.mjs and setup.sh. Docs point there.
const VERSION = /\b(Node(\.js)?|Python|Chrome|Firefox|Safari|pnpm|npm)\s+v?\d/;

const errors = [];
const report = (file, line, message) => errors.push(`${file}:${line}: ${message}`);

function listFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file && (FORK_FILES.has(file) || FORK_DIRS.some((d) => file.startsWith(d))))
    .filter((file) => TEXT.test(file) && !SKIP.test(file) && fs.existsSync(path.join(root, file)));
}

const slug = (heading) => heading.trim().toLowerCase()
  .replace(/[^\p{L}\p{N}\s_-]/gu, '')
  .replace(/\s/g, '-');

function anchors(file) {
  return new Set(stripCode(fs.readFileSync(file, 'utf8'))
    .split('\n')
    .filter((line) => /^#{1,6}\s/.test(line))
    .map((line) => slug(line.replace(/^#+/, ''))));
}

// Blanks fenced blocks and inline code, keeping line numbers.
function stripCode(text) {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, (block) => block.replace(/[^\n]/g, ''))
    .replace(/`[^`\n]*`/g, '');
}

function checkLinks(file, text) {
  const lines = stripCode(text).split('\n');
  lines.forEach((line, i) => {
    for (const [, target] of line.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      const [pathPart, anchor] = target.split('#');
      const resolved = pathPart ? path.resolve(path.dirname(path.join(root, file)), decodeURIComponent(pathPart)) : path.join(root, file);
      if (!fs.existsSync(resolved)) {
        report(file, i + 1, `broken link ${target}`);
      } else if (anchor && resolved.endsWith('.md') && !anchors(resolved).has(anchor)) {
        report(file, i + 1, `missing anchor ${target}`);
      }
    }
  });
}

// Scalar values listed under a job's `strategy.matrix`, without comments.
function matrixValues(block) {
  const lines = block.split('\n');
  const start = lines.findIndex((line) => /^\s+matrix:\s*$/.test(line));
  if (start < 0) return [];
  const indent = lines[start].search(/\S/);
  const values = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() && line.search(/\S/) <= indent) break;
    const list = line.replace(/\s#.*$/, '').match(/:\s*\[(.*)\]/)?.[1] ?? line.replace(/\s#.*$/, '').match(/^\s*-\s*(.+)$/)?.[1];
    if (list) values.push(...list.split(',').map((v) => v.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean));
  }
  return values;
}

function missingChecks() {
  const jobs = [];
  const workflows = path.join(root, '.github/workflows');
  for (const name of fs.readdirSync(workflows).filter((f) => /\.ya?ml$/.test(f))) {
    const text = fs.readFileSync(path.join(workflows, name), 'utf8');
    const body = text.split(/^jobs:\s*$/m)[1] ?? '';
    for (const block of body.split(/^ {2}(?=[\w-]+:\s*$)/m)) {
      const jobName = block.match(/^ {4}name:\s*(.+?)\s*$/m)?.[1].replace(/^(['"])(.*)\1$/, '$2');
      if (jobName) jobs.push({ name: jobName, block });
    }
  }
  return REQUIRED_CHECKS.filter((check) => !jobs.some(({ name, block }) => {
    if (name === check) return true;
    const value = check.startsWith(`${name} (`) && check.slice(name.length + 2, -1);
    return value && matrixValues(block).includes(value);
  }));
}

for (const file of listFiles()) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  text.split('\n').forEach((line, i) => {
    if (DASH.test(line)) report(file, i + 1, 'en or em dash; use a period or a comma');
    const comment = !file.endsWith('.md') && line.match(COMMENT);
    if (comment && HISTORY.test(comment[2])) report(file, i + 1, 'comment narrates history; describe the current code');
  });
  if (file.endsWith('.md')) {
    checkLinks(file, text);
    stripCode(text).split('\n').forEach((line, i) => {
      if (VERSION.test(line)) report(file, i + 1, 'version number in a doc; point to the file that sets it');
    });
  }
}
for (const check of missingChecks()) {
  errors.push(`.github/workflows: no job reports the required check "${check}". Keep the name, or update the master ruleset and REQUIRED_CHECKS.`);
}

for (const error of errors) console.error(error);
if (errors.length) process.exit(1);
console.log('lint: ok');
