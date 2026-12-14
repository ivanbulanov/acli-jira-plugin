import http from 'node:http';
import https from 'node:https';

const TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

function connectionError(cluster, error) {
  if (error.name === 'TimeoutError' || error.code === 'ABORT_ERR') {
    return new Error(`No answer from "${cluster.id}" within ${TIMEOUT_MS / 1000} seconds. Narrow the query or check the tunnel.`);
  }
  if (error.code === 'ECONNREFUSED' && cluster.tunnel) {
    const hint = cluster.tunnel.command ? ` Start it with: ${cluster.tunnel.command}` : '';
    return new Error(`The tunnel to "${cluster.id}" is not running.${hint}`);
  }
  return new Error(`Cannot reach "${cluster.id}": ${error.message}`);
}

/** Resolves with any HTTP status; rejects when there is no complete response. Redirects are not followed. */
export async function send(cluster, { method, path, body }) {
  const { url, tunnel } = cluster;
  const isHttps = url.protocol === 'https:';
  const transport = isHttps ? https : http;
  try {
    return await new Promise((resolve, reject) => {
      const request = transport.request(
        {
          method,
          path,
          host: tunnel?.host ?? url.hostname,
          port: tunnel?.port ?? (url.port || (isHttps ? 443 : 80)),
          // The certificate is checked against the real hostname even though the connection goes to the tunnel.
          servername: url.hostname,
          headers: {
            host: url.host,
            ...(body !== undefined && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }),
          },
          // A dedicated agent ignores HTTP proxy settings from the environment.
          agent: new transport.Agent(),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
        (response) => {
          const chunks = [];
          let length = 0;
          response.on('data', (chunk) => {
            length += chunk.length;
            if (length > MAX_RESPONSE_BYTES) {
              request.destroy(new Error('the response is over 5 MB; request fewer hits or use "_source" to pick fields'));
              return;
            }
            chunks.push(chunk);
          });
          response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
          response.on('error', reject);
        },
      );
      request.on('error', reject);
      request.end(body);
    });
  } catch (error) {
    throw connectionError(cluster, error);
  }
}
