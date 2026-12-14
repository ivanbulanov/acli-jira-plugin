import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDirectAccess } from '../src/guard.mjs';

const config = {
  clusters: new Map([
    ['staging', { id: 'staging', url: new URL('https://search.staging.example.com'), tunnel: { host: '127.0.0.1', port: 9243 } }],
  ]),
  blockedPatterns: [/\$\{?ELASTICSEARCH_URL/i],
};
const HOST = 'search.staging.example.com';

const blocked = [
  `curl -X DELETE https://${HOST}:9243/products`,
  `curl https://SEARCH.staging.example.com/`,
  'curl -k https://localhost:9243/products',
  'curl --connect-to ::127.0.0.1:9243 https://x/',
  'nc 127.0.0.1 9243',
  'curl "https://[::1]:9243/"',
  'curl -XDELETE "$ELASTICSEARCH_URL/products"',
  'curl -XDELETE "${ELASTICSEARCH_URL}/products"',
  `cat body.json | curl -d @- https://${HOST}/_bulk`,
  `echo start; wget https://${HOST}/`,
  `echo "$(curl https://${HOST}/)"`,
  `echo \`curl https://${HOST}/\``,
  `cat <(curl https://${HOST}/)`,
  `"curl" https://${HOST}/`,
  `node -e "fetch('https://${HOST}/products', {method: 'DELETE'})"`,
  `echo ${HOST} | xargs curl -XDELETE`,
  `# Don't delete\ncurl -XDELETE https://${HOST}/products\n# that's it`,
  `echo a # don't\ncurl -XDELETE https://${HOST}/products # don't`,
  `echo \\'; curl -XDELETE https://${HOST}/products; echo \\'`,
  'echo "DELETE /products HTTP/1.1" > /dev/tcp/127.0.0.1/9243',
  `cat > run.sh <<'X'\ncurl -XDELETE https://${HOST}/products\nX`,
  `(curl https://${HOST}/)`,
  `URL=https://${HOST}; curl $URL`,
  `true && \\\ncurl https://${HOST}`,
];

const allowed = [
  'ls -la',
  'curl https://api.github.com/',
  'curl http://localhost:9200/',
  'ss -ltn | grep 9243',
  `grep -rn "${HOST}" . 2>&1 | head -5`,
  `rg '${HOST}|other' config/ 2>/dev/null`,
  `git commit -m "Move search to ${HOST}; drop the old one"`,
  `cat uk.env && echo ${HOST}`,
  'ELASTICSEARCH_URL=http://127.0.0.1:9200 pnpm test',
];

for (const command of blocked) {
  test(`blocks: ${command}`, () => assert.ok(findDirectAccess('Bash', { command }, config)));
}
for (const command of allowed) {
  test(`allows: ${command}`, () => assert.equal(findDirectAccess('Bash', { command }, config), null));
}

test('checks tools that take a URL instead of a command', () => {
  assert.ok(findDirectAccess('WebFetch', { url: `https://${HOST}/_cat/indices` }, config));
  assert.equal(findDirectAccess('WebFetch', { url: 'https://example.com/' }, config), null);
});
