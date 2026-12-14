const LOOPBACK = /\blocalhost\b|\b127(?:\.\d{1,3}){1,3}\b|\b0\.0\.0\.0\b|\[::1\]|\bhost\.docker\.internal\b/i;

// Commands that can show or record a cluster address but do not connect to it.
const INSPECTION_COMMANDS = new Set([
  'cat', 'cd', 'cut', 'diff', 'echo', 'egrep', 'fgrep', 'file', 'gh', 'git', 'grep', 'head', 'jq', 'ls', 'lsof',
  'pgrep', 'printf', 'ps', 'rg', 'sed', 'sort', 'ss', 'stat', 'tail', 'true', 'uniq', 'wc',
]);

function findEndpoint(text, { clusters, blockedPatterns }) {
  for (const { id, url, tunnel } of clusters.values()) {
    if (text.toLowerCase().includes(url.hostname)) {
      return `cluster "${id}"`;
    }
    if (tunnel && LOOPBACK.test(text) && new RegExp(`\\b${tunnel.port}\\b`).test(text)) {
      return `the tunnel to cluster "${id}"`;
    }
  }
  const pattern = blockedPatterns.find((candidate) => candidate.test(text));
  return pattern ? `an address matching ${pattern}` : null;
}

/**
 * True only when every command in the line is an inspection command. Anything this simple parser cannot follow
 * (substitutions, comments, subshells) counts as not inspection, so the caller blocks it.
 */
export function isInspectionOnly(command) {
  const withoutQuotes = command.replace(/\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g, (token) => {
    if (token.startsWith('\\')) {
      return ' ';
    }
    return token.startsWith('"') && /\$\(|`/.test(token) ? token : '""';
  });
  if (/\$\(|`|[<>]\(|(^|\s)#/.test(withoutQuotes) || /\/dev\/(tcp|udp)\//.test(command)) {
    return false;
  }
  return withoutQuotes
    .replace(/\d*>&\d+|&>/g, ' ')
    .split(/[;|&\n]+/)
    .map((segment) => segment.trim().split(/\s+/)[0])
    .filter((name) => name !== '')
    .every((name) => INSPECTION_COMMANDS.has(name));
}

/** Returns what the tool call would reach, or null when it may run. */
export function findDirectAccess(toolName, toolInput, config) {
  if (typeof toolInput?.command === 'string') {
    const endpoint = findEndpoint(toolInput.command, config);
    return endpoint && !isInspectionOnly(toolInput.command) ? endpoint : null;
  }
  return findEndpoint(JSON.stringify(toolInput ?? {}), config);
}
