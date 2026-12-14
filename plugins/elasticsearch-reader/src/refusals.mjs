import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX_DETAIL_LENGTH = 500;

export function logRefusal(source, reason, detail) {
  const directory = join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'elasticsearch-reader');
  const entry = { at: new Date().toISOString(), source, reason, cwd: process.cwd(), detail: detail.slice(0, MAX_DETAIL_LENGTH) };
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    appendFileSync(join(directory, 'refusals.jsonl'), `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch {
    // A refusal must still be returned to the agent when the log cannot be written.
  }
}
