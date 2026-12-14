# Elasticsearch Reader

Read-only access to preconfigured Elasticsearch clusters for Claude Code. It has two parts:

- **An MCP tool, `es_read`**, that can only send a fixed list of read requests.
- **A `PreToolUse` hook** that blocks shell commands and browser calls that go to the same clusters directly.

## Prerequisites

- Node.js 20 or later on `PATH`. There is nothing to install or build.
- A route to each cluster, usually a tunnel. Clusters that need a login are not supported.

## Installation

```
/plugin install elasticsearch-reader --marketplace ivanbulanov/ivanbulanov-plugins
```

## Configuration

Copy [`clusters.example.json`](./clusters.example.json) to `~/.config/elasticsearch-reader/clusters.json` and edit it.
`ES_READER_CONFIG` overrides the path. Keep the file out of version control: it names your hosts.

| Field | Meaning |
|-------|---------|
| `clusters.<id>.url` | Scheme, host and optional port of the cluster itself |
| `clusters.<id>.description` | Shown to the agent |
| `clusters.<id>.tunnel.port` | Local port to connect to. The TLS certificate is still checked against the host in `url` |
| `clusters.<id>.tunnel.host` | Defaults to `127.0.0.1` |
| `clusters.<id>.tunnel.command` | Shown to the agent when the tunnel is down |
| `blockedPatterns` | Extra regular expressions for the hook, matched against the whole command, ignoring case |

## Operations

`info`, `health`, `indices`, `aliases`, `mapping`, `settings`, `get`, `count` and `search`.

The agent supplies an operation, an index, a document id and a body, never an HTTP method or a path. Filtering by method
would not be enough: `POST /_delete_by_query` deletes documents, and `GET /_flush` has side effects.

Searches return at most 100 hits and stop after 20 seconds. Scripts, scrolling and searching every index are refused.

## What the hook does and does not stop

The hook denies a command that contains a cluster's host name, a loopback address together with a tunnel port, or a
match for `blockedPatterns`. Commands made up only of inspection tools such as `grep`, `cat` and `git` are allowed, so
the address can still be searched for and committed.

It prevents mistakes, not a deliberate bypass. A script file that contains the address, or an application started with
its normal configuration, still reaches the cluster. If writes must be impossible, enforce that on the cluster or in the
network.

If the configuration file is invalid, the hook shows a warning and blocks nothing.

Refused requests are logged to `~/.local/state/elasticsearch-reader/refusals.jsonl`.

## Tests

```bash
node --test test/
```
