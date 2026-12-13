import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { createHost } from '../src/host-node.mjs';

test('run_js returns stdout and has no network access', async () => {
  const server = http.createServer((req, res) => res.end('reached'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { run_js: runJs } = createHost({ FS: null });
    const url = `http://127.0.0.1:${server.address().port}/`;
    const stdout = await runJs(`fetch('${url}').then((r) => r.text(), (e) => e.cause?.code).then(console.log)`);
    assert.equal(stdout, 'ERR_ACCESS_DENIED\n');
  } finally {
    server.close();
  }
});
