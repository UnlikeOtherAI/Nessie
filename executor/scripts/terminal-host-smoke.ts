import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'

import { createCodingHarness } from '../test/coding-session-harness.js'

// Explicit operator-run smoke, never an automatic test that spends a subscription.
// Start two instances of the named real CLI, as an agent names it, under
// allow-all command rules, and control them over the executor's actual MCP
// transport. All state and work are temporary.
const command: unknown = JSON.parse(process.env.NESSIE_TERMINAL_SMOKE_COMMAND ?? 'null')
assert(Array.isArray(command) && command.length && command.every((part) => typeof part === 'string'))
const harness = await createCodingHarness({
  agentEnv: { inheritUserSession: true, set: {
    PATH: process.env.PATH ?? '',
    ...(process.env.LD_LIBRARY_PATH ? { LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH } : {}),
  } },
})
const lines = createInterface({ input: process.stdin })
const ids: string[] = []
let stopped = false
try {
  for (const title of ['Live CLI one', 'Live CLI two']) {
    const result = await harness.call('session_start', { agent: 'terminal', command, cwd: harness.root, title,
      visible: process.env.NESSIE_TERMINAL_SMOKE_VISIBLE !== '0' })
    assert.equal(result.ok, true, JSON.stringify(result.body))
    ids.push(String(result.body.sessionId))
  }
  console.log(JSON.stringify({ sessions: ids, platform: process.platform }))
  const previous = new Map<string, string>()
  const poll = (async () => {
    while (!stopped) {
      for (const [index, sessionId] of ids.entries()) {
        const answer = await harness.call('terminal_read', { sessionId })
        const text = String(answer.body.text ?? JSON.stringify(answer.body))
        const snapshot = JSON.stringify({
          index, status: answer.body.status, reason: answer.body.reason, exitCode: answer.body.exitCode, screen: text,
          visible: answer.body.visible, windowError: answer.body.windowError,
        })
        // Closing a session can preserve its last screen. Still report the
        // lifecycle change, otherwise the operator never sees that it ended.
        if (previous.get(sessionId) !== snapshot) {
          previous.set(sessionId, snapshot)
          console.log(snapshot)
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 2_000))
    }
  })()
  for await (const line of lines) {
    const input = JSON.parse(line) as { index?: number; data?: string; action?: string; visible?: boolean; scrollOffset?: number }
    if (input.action === 'finish') break
    if (input.action === 'reconnect') {
      await harness.restartBridge()
      console.log('MCP transport reconnected; sessions retained')
    } else {
      const sessionId = ids[input.index ?? 0]
      assert(sessionId)
      const tool = input.action === 'close' ? 'session_close'
        : input.action === 'interrupt' ? 'session_interrupt'
        : input.action === 'visibility' ? 'terminal_visibility'
        : input.action === 'read' ? 'terminal_read' : 'session_send'
      const answer = await harness.call(tool, { sessionId,
        ...(tool === 'session_send' ? { message: input.data, terminal: true } : {}),
        ...(tool === 'terminal_visibility' ? { visible: input.visible } : {}),
        ...(tool === 'terminal_read' ? { scrollOffset: input.scrollOffset } : {}),
      })
      assert.equal(answer.ok, true, JSON.stringify(answer.body))
      console.log(JSON.stringify({ accepted: true, index: input.index ?? 0 }))
      if (tool === 'terminal_read') console.log(JSON.stringify(answer.body))
    }
  }
  stopped = true
  await poll
} finally {
  stopped = true
  lines.close()
  await harness.cleanup()
}
