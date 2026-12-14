#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { send } from './client.mjs';
import { configPath, loadConfig } from './config.mjs';
import { logRefusal } from './refusals.mjs';
import { buildRequest, MAX_HITS, OPERATION_NAMES, RefusedError } from './requests.mjs';

const TOOL_NAME = 'es_read';
const LATEST_PROTOCOL_VERSION = '2025-06-18';

function describeClusters() {
  try {
    const config = loadConfig();
    if (!config || config.clusters.size === 0) {
      return `No clusters are configured. Ask the user to create ${configPath()}.`;
    }
    return `Clusters: ${[...config.clusters.values()].map(({ id, description }) => `${id} (${description})`).join('; ')}.`;
  } catch (error) {
    return `The cluster configuration ${configPath()} is invalid: ${error.message}.`;
  }
}

function toolDefinition() {
  return {
    name: TOOL_NAME,
    description:
      'Read from a preconfigured Elasticsearch cluster. This is the only approved way to reach these clusters; ' +
      `nothing can be written or deleted through it. ${describeClusters()} ` +
      'Operations: info, health, indices and aliases list the cluster; mapping and settings describe an index; ' +
      'get fetches one document by id; count takes a body with "query"; search takes a search request body. ' +
      `Search returns 10 hits by default and at most ${MAX_HITS}; totals stop at 10,000 unless track_total_hits is true. ` +
      'Scripts and scrolling are not available. Use "_source" to pick fields and keep results small.',
    inputSchema: {
      type: 'object',
      properties: {
        cluster: { type: 'string', description: 'Cluster id' },
        operation: { type: 'string', enum: OPERATION_NAMES },
        index: {
          type: 'string',
          description: 'Index, alias or wildcard, comma-separated. Optional for health, indices and aliases.',
        },
        id: { type: 'string', description: 'Document id, for get' },
        body: { type: 'object', description: 'Request body, for search and count' },
      },
      required: ['cluster', 'operation'],
      additionalProperties: false,
    },
    annotations: { title: 'Read Elasticsearch', readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  };
}

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

async function read(args) {
  const config = loadConfig();
  const cluster = config?.clusters.get(args.cluster);
  if (!cluster) {
    throw new Error(`Unknown cluster "${args.cluster}". ${describeClusters()}`);
  }
  const { status, text } = await send(cluster, buildRequest(args));
  if (status < 200 || status > 299) {
    return textResult(`HTTP ${status} from "${cluster.id}": ${text.slice(0, 4000)}`, true);
  }
  if (args.operation === 'search' && /^\{[^{}]*"timed_out":true/.test(text)) {
    return textResult(`WARNING: the search timed out, so these results are partial.\n${text}`);
  }
  return textResult(text);
}

async function callTool({ name, arguments: args = {} }) {
  if (name !== TOOL_NAME) {
    return textResult(`Unknown tool "${name}".`, true);
  }
  try {
    return await read(args);
  } catch (error) {
    if (error instanceof RefusedError) {
      logRefusal('mcp', error.message, JSON.stringify(args));
      return textResult(`Refused: ${error.message} Do not look for another way to send this request; ask the user.`, true);
    }
    return textResult(error.message, true);
  }
}

async function handle({ method, params }) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params?.protocolVersion ?? LATEST_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'elasticsearch-reader', version: '0.1.0' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: [toolDefinition()] };
    case 'tools/call':
      return callTool(params);
    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

function reply(message) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}

async function onLine(line) {
  if (line.trim() === '') {
    return;
  }
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    reply({ id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  // Notifications have no id and must not be answered.
  if (message.id === undefined) {
    return;
  }
  try {
    reply({ id: message.id, result: await handle(message) });
  } catch (error) {
    reply({ id: message.id, error: { code: error.code ?? -32603, message: error.message } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => void onLine(line));
