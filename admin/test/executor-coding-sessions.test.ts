import assert from 'node:assert/strict'
import test from 'node:test'

import { EXECUTOR_CODING_SESSIONS_RECHECK_MS } from '../src/facades/executors/coding-sessions'

test('the open list follows the machine’s report at the heartbeat’s pace', () => {
  // The rows are the last local-MCP report, which any heartbeat may replace.
  assert.equal(EXECUTOR_CODING_SESSIONS_RECHECK_MS, 20_000, 'the daemon heartbeats every 20 s')
})
