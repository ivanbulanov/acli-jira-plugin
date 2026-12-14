import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = (name) => fileURLToPath(new URL(`../src/${name}`, import.meta.url));

let directory;
let env;
let elasticsearch;
let received;
let respond;

before(async () => {
  directory = mkdtempSync(join(tmpdir(), 'es-reader-test-'));
  elasticsearch = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({ method: request.method, url: request.url, host: request.headers.host, body });
      respond(response);
    });
  });
  await new Promise((resolve) => elasticsearch.listen(0, '127.0.0.1', resolve));
  writeFileSync(
    join(directory, 'clusters.json'),
    JSON.stringify({
      clusters: {
        staging: { description: 'Staging', url: 'http://search.example.com', tunnel: { port: elasticsearch.address().port } },
        down: { url: 'http://down.example.com', tunnel: { port: 1, command: 'start-the-tunnel' } },
      },
    }),
  );
  env = { ...process.env, ES_READER_CONFIG: join(directory, 'clusters.json'), XDG_STATE_HOME: directory };
});

after(() => {
  elasticsearch.close();
  rmSync(directory, { recursive: true });
});

async function callServer(messages, serverEnv = env) {
  received = [];
  const child = spawn('node', [source('server.mjs')], { env: serverEnv, stdio: ['pipe', 'pipe', 'inherit'] });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stdin.end(messages.map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join(''));
  await new Promise((resolve) => child.on('close', resolve));
  return output.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function callTool(args, serverEnv) {
  const [response] = await callServer([{ id: 1, method: 'tools/call', params: { name: 'es_read', arguments: args } }], serverEnv);
  return { isError: response.result.isError, text: response.result.content[0].text };
}

function runHook(command, hookEnv = env) {
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command } });
  const { status, stdout } = spawnSync('node', [source('guard-hook.mjs')], { env: hookEnv, input, encoding: 'utf8' });
  return { status, output: stdout ? JSON.parse(stdout) : null };
}

test('answers the MCP handshake and ignores notifications', async () => {
  const responses = await callServer([
    { id: 0, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    { method: 'notifications/initialized' },
    { id: 1, method: 'tools/list' },
    { id: 2, method: 'resources/list' },
  ]);
  assert.deepEqual(responses.map(({ id }) => id), [0, 1, 2]);
  assert.equal(responses[0].result.protocolVersion, '2025-03-26');
  assert.match(responses[1].result.tools[0].description, /staging \(Staging\)/);
  assert.equal(responses[2].error.code, -32601);
});

test('sends the request through the tunnel with the real host name', async () => {
  respond = (response) => response.end('{"took":1,"timed_out":false}');
  const result = await callTool({ cluster: 'staging', operation: 'search', index: 'products', body: { size: 1 } });
  assert.deepEqual(result, { isError: false, text: '{"took":1,"timed_out":false}' });
  assert.deepEqual(received, [
    { method: 'POST', url: '/products/_search', host: 'search.example.com', body: '{"size":1,"timeout":"20s"}' },
  ]);
});

test('marks partial results, HTTP errors and redirects', async () => {
  respond = (response) => response.end('{"took":1,"timed_out":true}');
  assert.match((await callTool({ cluster: 'staging', operation: 'search', index: 'products' })).text, /^WARNING/);
  for (const status of [302, 404]) {
    respond = (response) => response.writeHead(status, { location: '/elsewhere' }).end('no');
    const result = await callTool({ cluster: 'staging', operation: 'info' });
    assert.equal(result.isError, true);
    assert.match(result.text, new RegExp(`HTTP ${status}`));
    assert.equal(received.length, 1);
  }
});

test('rejects a response that is too large', async () => {
  respond = (response) => response.end('x'.repeat(6 * 1024 * 1024));
  assert.match((await callTool({ cluster: 'staging', operation: 'info' })).text, /over 5 MB/);
});

test('says how to start a tunnel that is down, and names unknown clusters', async () => {
  assert.match((await callTool({ cluster: 'down', operation: 'info' })).text, /start-the-tunnel/);
  assert.match((await callTool({ cluster: 'nope', operation: 'info' })).text, /Unknown cluster "nope"/);
});

test('refuses and logs a destructive request without contacting the cluster', async () => {
  const result = await callTool({ cluster: 'staging', operation: 'search', index: 'products/_delete_by_query' });
  assert.equal(result.isError, true);
  assert.match(result.text, /^Refused/);
  assert.equal(received.length, 0);
  assert.match(readFileSync(join(directory, 'elasticsearch-reader', 'refusals.jsonl'), 'utf8'), /_delete_by_query/);
});

test('the hook denies direct access and stays silent otherwise', () => {
  const denied = runHook('curl -XDELETE http://search.example.com/products');
  assert.equal(denied.output.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(runHook('ls'), { status: 0, output: null });
});

test('the hook allows everything without a configuration, and warns about a broken one', () => {
  assert.deepEqual(runHook('ls', { ...env, ES_READER_CONFIG: join(directory, 'missing.json') }), { status: 0, output: null });
  writeFileSync(join(directory, 'broken.json'), '{');
  assert.match(runHook('ls', { ...env, ES_READER_CONFIG: join(directory, 'broken.json') }).output.systemMessage, /NOT being blocked/);
});
