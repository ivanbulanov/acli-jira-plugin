import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRequest, RefusedError } from '../src/requests.mjs';

function refuses(args, message) {
  assert.throws(() => buildRequest(args), (error) => error instanceof RefusedError && message.test(error.message));
}

test('builds the request for each read operation', () => {
  const cases = [
    [{ operation: 'info' }, 'GET', '/'],
    [{ operation: 'health' }, 'GET', '/_cluster/health'],
    [{ operation: 'health', index: 'products' }, 'GET', '/_cluster/health/products'],
    [{ operation: 'indices', index: 'products-*' }, 'GET', '/_cat/indices/products-*?v=true&h=health,status,index,docs.count,store.size&s=index'],
    [{ operation: 'aliases' }, 'GET', '/_cat/aliases?v=true&h=alias,index&s=alias'],
    [{ operation: 'mapping', index: 'products,titles' }, 'GET', '/products,titles/_mapping'],
    [{ operation: 'settings', index: '.kibana' }, 'GET', '/.kibana/_settings'],
    [{ operation: 'get', index: 'products', id: 'a/b?c' }, 'GET', '/products/_doc/a%2Fb%3Fc'],
    [{ operation: 'count', index: 'products' }, 'POST', '/products/_count'],
    [{ operation: 'search', index: 'products' }, 'POST', '/products/_search'],
  ];
  for (const [args, method, path] of cases) {
    const request = buildRequest({ cluster: 'staging', ...args });
    assert.equal(request.method, method);
    assert.equal(request.path, path);
  }
});

test('refuses operations that are not on the list', () => {
  for (const operation of ['delete', '_delete_by_query', 'bulk', 'reindex', 'DELETE', 'constructor', '__proto__', undefined]) {
    refuses({ operation, index: 'products' }, /not a read operation/);
  }
});

test('refuses index names that would change the path', () => {
  const names = [
    'products/_delete_by_query', '_all', '_bulk', 'products?x=1', 'products%2F_close', '..', '.', '../products',
    'products,_flush', 'products#', 'products ', 'products\n', '<products-{now}>', 'remote:products', '-products', 'products,',
  ];
  for (const index of names) {
    for (const operation of ['search', 'count', 'get', 'mapping', 'settings', 'indices', 'aliases', 'health']) {
      refuses({ operation, index, id: '1' }, /not an index name/);
    }
  }
});

test('refuses to search every index, and document ids that are path segments', () => {
  refuses({ operation: 'search', index: '*' }, /every index/);
  refuses({ operation: 'count', index: 'products,**' }, /every index/);
  refuses({ operation: 'get', index: 'products', id: '..' }, /document "id"/);
  refuses({ operation: 'get', index: 'products' }, /document "id"/);
});

test('refuses unknown arguments', () => {
  refuses({ operation: 'search', index: 'products', method: 'DELETE' }, /Unknown arguments: method/);
});

test('limits the search body', () => {
  const body = (value) => JSON.parse(buildRequest({ operation: 'search', index: 'products', body: value }).body);
  assert.deepEqual(body(undefined), { size: 10, timeout: '20s' });
  assert.deepEqual(body({ size: 0, query: { match_all: {} } }), { query: { match_all: {} }, size: 0, timeout: '20s' });
  for (const size of [101, -1, 1.5, '50', null]) {
    refuses({ operation: 'search', index: 'products', body: { size } }, /"size" must be/);
  }
  for (const key of ['timeout', 'pit', 'script_fields', 'runtime_mappings', 'slice']) {
    refuses({ operation: 'search', index: 'products', body: { [key]: {} } }, /Not allowed in "body"/);
  }
  refuses({ operation: 'count', index: 'products', body: { size: 1 } }, /Not allowed in "body"/);
  refuses({ operation: 'search', index: 'products', body: '{"size":1}' }, /must be a JSON object/);
});

test('refuses scripts at any depth but allows fields such as description', () => {
  const bodies = [
    { query: { script_score: {} } },
    { query: { bool: { filter: [{ script: { script: 'x' } }] } } },
    { sort: [{ _script: {} }] },
    { aggs: { a: { scripted_metric: {} } } },
    { aggs: { a: { aggs: { b: { bucket_script: {} } } } } },
    { query: { terms_set: { f: { minimum_should_match_script: {} } } } },
  ];
  for (const body of bodies) {
    refuses({ operation: 'search', index: 'products', body }, /Scripts are not allowed/);
  }
  buildRequest({ operation: 'search', index: 'products', body: { query: { match: { description: 'script' } } } });
});
