#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { configPath, loadConfig } from './config.mjs';
import { findDirectAccess } from './guard.mjs';
import { logRefusal } from './refusals.mjs';

function loadConfigOrWarn() {
  try {
    return loadConfig();
  } catch (error) {
    // Blocking here would disable every shell command in every session because of one typo.
    const systemMessage = `elasticsearch-reader: direct cluster access is NOT being blocked, because ${configPath()} is invalid: ${error.message}`;
    process.stdout.write(JSON.stringify({ systemMessage }));
    return null;
  }
}

const { tool_name: toolName, tool_input: toolInput } = JSON.parse(readFileSync(0, 'utf8'));
const config = loadConfigOrWarn();
const endpoint = config && findDirectAccess(toolName, toolInput, config);

if (endpoint) {
  logRefusal('hook', `direct access to ${endpoint}`, JSON.stringify(toolInput));
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason:
          `Blocked: this would reach ${endpoint} directly. Use the read-only es_read MCP tool instead. If it does not ` +
          'cover what you need, tell the user; do not hide the address in a variable, script or file.',
      },
    }),
  );
}
