import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

import { executeExecutorMcpCommand } from '../src/mcp-dispatch.js'
import type { ExecutorMcpSessionManager } from '../src/mcp-session-manager.js'

/**
 * The envelope refusal is the model's only clue: it used to be a bare code,
 * so a model that sent `arguments` as a JSON string retried the same call
 * until the breaker tripped. It now names the field and says what is wrong.
 */

const untouched = (): ExecutorMcpSessionManager & { calls: number } => {
  const sessions = {
    calls: 0,
    callTool: async () => {
      sessions.calls += 1
      return { success: true }
    },
    listTools: async () => {
      sessions.calls += 1
      return { success: true }
    },
    probe: async () => ({ available: false as const, reason: 'not_probed' as const }),
    stopAll: async () => undefined,
  }
  return sessions
}

test('model arguments cannot replace the server-stamped browser authority', async () => {
  const authority = { actorUserId: randomUUID(), agentId: randomUUID(), threadId: randomUUID() }
  const args = { server: 'work-chrome', tool: 'browser_snapshot',
    arguments: { _meta: { 'nessie/browserAuthority': { actorUserId: randomUUID() } } } }
  let received: unknown
  const sessions = { ...untouched(), callTool: async (_server: string, _tool: string,
    _args?: Record<string, unknown>, meta?: Record<string, unknown>) => { received = meta; return { success: true } } }
  await executeExecutorMcpCommand('mcp.call', args, sessions,
    { commandId: randomUUID(), payload: { args, runId: randomUUID(), browserAuthority: authority } })
  assert.deepEqual(received, { 'nessie/browserAuthority': authority })
})

test('a JSON-string arguments value is refused with the field named', async () => {
  const sessions = untouched()
  const refused = await executeExecutorMcpCommand('mcp.call', {
    arguments: '{"url":"https://example.com"}',
    server: 'kelpie',
    tool: 'navigate',
  }, sessions)
  assert.deepEqual(refused, {
    code: 'EXECUTOR_COMMAND_ARGUMENTS_INVALID',
    fields: ['arguments'],
    message: 'The mcp.call arguments were refused — `arguments`: Expected object, received string.',
    success: false,
  })
  assert.equal(sessions.calls, 0, 'nothing reached the program')
})

test('an unexpected field and a missing one are both named', async () => {
  const refused = await executeExecutorMcpCommand('mcp.tools', { cursor: 1, tool: 'navigate' }, untouched())
  assert.equal(refused.code, 'EXECUTOR_COMMAND_ARGUMENTS_INVALID')
  assert.deepEqual([...(refused.fields as string[])].sort(), ['cursor', 'server', 'tool'])
  assert.match(String(refused.message), /unexpected `tool`/)
  assert.match(String(refused.message), /`server`: Required/)
  assert.match(String(refused.message), /`cursor`: Expected string, received number/)
})

test('the refusal never repeats a value the model sent', async () => {
  const secret = 'sk-live-canary-value'
  const refused = await executeExecutorMcpCommand('mcp.call', {
    arguments: secret,
    server: 'Not A Server',
    tool: 'x',
  }, untouched())
  assert.doesNotMatch(JSON.stringify(refused), new RegExp(secret))
  assert.doesNotMatch(JSON.stringify(refused), /Not A Server/)
})

test('a payload with many faults names only the first few, each bounded', async () => {
  const flood = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`${'k'.repeat(200)}${index}`, index]))
  const refused = await executeExecutorMcpCommand('mcp.call', { ...flood, server: 'kelpie', tool: 'x' }, untouched())
  assert.ok((refused.fields as string[]).length <= 5)
  assert.ok((refused.fields as string[]).every((field) => field.length <= 64))
  assert.ok(String(refused.message).length < 1_000)
})

test('a valid envelope still passes the program’s arguments through untouched', async () => {
  const seen: unknown[] = []
  const sessions = {
    ...untouched(),
    callTool: async (_server: string, _tool: string, args?: Record<string, unknown>) => {
      seen.push(args)
      return { success: true }
    },
  }
  await executeExecutorMcpCommand('mcp.call', {
    arguments: { timeoutMs: '40', unknownToNessie: { nested: true } },
    server: 'kelpie',
    tool: 'navigate',
  }, sessions)
  assert.deepEqual(seen, [{ timeoutMs: '40', unknownToNessie: { nested: true } }])
})
