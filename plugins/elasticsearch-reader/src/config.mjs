import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function configPath() {
  return (
    process.env.ES_READER_CONFIG ??
    join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'elasticsearch-reader', 'clusters.json')
  );
}

function parseCluster(id, raw) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error(`cluster id "${id}" must be lower-case letters, digits and dashes`);
  }
  const url = new URL(raw.url);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`cluster "${id}": url must be http or https`);
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`cluster "${id}": url must contain only a scheme, a host and an optional port`);
  }
  const { tunnel } = raw;
  if (tunnel && !(Number.isInteger(tunnel.port) && tunnel.port > 0 && tunnel.port < 65536)) {
    throw new Error(`cluster "${id}": tunnel.port must be a port number`);
  }
  return {
    id,
    description: raw.description ?? '',
    url,
    tunnel: tunnel && { host: tunnel.host ?? '127.0.0.1', port: tunnel.port, command: tunnel.command },
  };
}

/** Returns null when the file does not exist; throws when it exists but is invalid. */
export function loadConfig(path = configPath()) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  const raw = JSON.parse(text);
  return {
    clusters: new Map(Object.entries(raw.clusters ?? {}).map(([id, cluster]) => [id, parseCluster(id, cluster)])),
    blockedPatterns: (raw.blockedPatterns ?? []).map((pattern) => new RegExp(pattern, 'i')),
  };
}
