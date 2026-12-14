export class RefusedError extends Error {}

export const MAX_HITS = 100;

const SEARCH_TIMEOUT = '20s';

const SEARCH_KEYS = new Set([
  '_source', 'aggregations', 'aggs', 'collapse', 'docvalue_fields', 'explain', 'fields', 'from', 'highlight',
  'indices_boost', 'min_score', 'post_filter', 'profile', 'query', 'rescore', 'search_after', 'size', 'sort',
  'stored_fields', 'suggest', 'terminate_after', 'track_scores', 'track_total_hits', 'version',
]);

// Matches script, _script, script_score, scripted_metric and bucket_script, but not "description".
const SCRIPT_KEY = /(^|_)script(s|ed)?(_|$)/i;

const INDEX_NAME = /^[a-z0-9.*][a-z0-9._*-]*$/;

function indexPath(index) {
  if (typeof index !== 'string' || index === '') {
    throw new RefusedError('This operation needs an "index".');
  }
  for (const name of index.split(',')) {
    if (!INDEX_NAME.test(name) || /^\.+$/.test(name)) {
      throw new RefusedError(
        `"${name}" is not an index name. Use index names, aliases or wildcards such as "products-*", separated by commas.`,
      );
    }
  }
  return index;
}

function narrowIndexPath(index) {
  const path = indexPath(index);
  if (path.split(',').some((name) => /^\*+$/.test(name))) {
    throw new RefusedError('Searching every index at once is not allowed. Name the indices to read.');
  }
  return path;
}

function optionalIndexSuffix(index) {
  return index === undefined ? '' : `/${indexPath(index)}`;
}

function documentId(id) {
  if (typeof id !== 'string' || id === '' || /^\.+$/.test(id)) {
    throw new RefusedError('The "get" operation needs a document "id".');
  }
  return encodeURIComponent(id);
}

function rejectScripts(value) {
  if (Array.isArray(value)) {
    value.forEach(rejectScripts);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (SCRIPT_KEY.test(key)) {
        throw new RefusedError(`Scripts are not allowed because of the load they can cause (found "${key}").`);
      }
      rejectScripts(child);
    }
  }
}

function checkedBody(body, allowedKeys) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new RefusedError('"body" must be a JSON object.');
  }
  const unknownKeys = Object.keys(body).filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length > 0) {
    throw new RefusedError(`Not allowed in "body": ${unknownKeys.join(', ')}. Allowed: ${[...allowedKeys].join(', ')}.`);
  }
  rejectScripts(body);
  return body;
}

function searchBody(body = {}) {
  const { size = 10, ...rest } = checkedBody(body, SEARCH_KEYS);
  if (!Number.isInteger(size) || size < 0 || size > MAX_HITS) {
    throw new RefusedError(`"size" must be between 0 and ${MAX_HITS}. Page with "search_after", or use aggregations.`);
  }
  return { ...rest, size, timeout: SEARCH_TIMEOUT };
}

const OPERATIONS = {
  info: () => ({ path: '/' }),
  health: ({ index }) => ({ path: `/_cluster/health${optionalIndexSuffix(index)}` }),
  indices: ({ index }) => ({
    path: `/_cat/indices${optionalIndexSuffix(index)}?v=true&h=health,status,index,docs.count,store.size&s=index`,
  }),
  aliases: ({ index }) => ({ path: `/_cat/aliases${optionalIndexSuffix(index)}?v=true&h=alias,index&s=alias` }),
  mapping: ({ index }) => ({ path: `/${indexPath(index)}/_mapping` }),
  settings: ({ index }) => ({ path: `/${indexPath(index)}/_settings` }),
  get: ({ index, id }) => ({ path: `/${indexPath(index)}/_doc/${documentId(id)}` }),
  count: ({ index, body = {} }) => ({
    path: `/${narrowIndexPath(index)}/_count`,
    body: checkedBody(body, new Set(['query'])),
  }),
  search: ({ index, body }) => ({ path: `/${narrowIndexPath(index)}/_search`, body: searchBody(body) }),
};

export const OPERATION_NAMES = Object.keys(OPERATIONS);

const ARGUMENT_NAMES = new Set(['cluster', 'operation', 'index', 'id', 'body']);

/**
 * Turns tool arguments into the HTTP request to send. Callers never supply a method, a path or a query string, so an
 * operation missing from OPERATIONS cannot be reached.
 */
export function buildRequest(args) {
  const unknown = Object.keys(args).filter((name) => !ARGUMENT_NAMES.has(name));
  if (unknown.length > 0) {
    throw new RefusedError(`Unknown arguments: ${unknown.join(', ')}.`);
  }
  if (!Object.hasOwn(OPERATIONS, args.operation)) {
    throw new RefusedError(`"${args.operation}" is not a read operation. Allowed: ${OPERATION_NAMES.join(', ')}.`);
  }
  const { path, body } = OPERATIONS[args.operation](args);
  return body === undefined ? { method: 'GET', path } : { method: 'POST', path, body: JSON.stringify(body) };
}
