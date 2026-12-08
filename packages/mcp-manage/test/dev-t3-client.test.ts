import test from 'node:test'
import assert from 'node:assert/strict'
import { McpAuthError } from '@nessie/mcp-client'
import { DevT3Client } from '../src/dev-t3-client.js'
import { publicThreadUrl } from '../src/dev-thread-log.js'

test('unrecognized T3 responses and foreign thread ids fail closed', async () => {
  const client = new DevT3Client(async () => ({ isError: false, content: [], structuredContent: {
    threadId: 'someone-else', status: 'idle', timedOut: false, runId: null,
  } }), async () => {})
  await assert.rejects(client.wait('mine', 10), { state: 'invalid_response' })
  await assert.rejects(client.projects(), { state: 'invalid_response' })
})
test('only a rejected credential signals signed out and records the credential failure', async () => {
  let recorded = 0
  for (const statusCode of [401, 403]) {
    const client = new DevT3Client(async () => { throw new McpAuthError('Denied', { statusCode }) },
      async () => { recorded++ })
    await assert.rejects(client.projects(), { state: statusCode === 401 ? 'signed_out' : 'unreachable' })
  }
  assert.equal(recorded, 1)
})

test('the activity cursor survives redaction of a forked thread', async () => {
  const at = '2026-12-07T12:00:00.000Z'
  const item = { sourceThreadId: 'ticket', visibility: 'local', itemId: 'message', position: 2,
    type: 'assistant_message', status: 'completed', title: null, text: 'Ready', textTruncated: false, updatedAt: at }
  const client = new DevT3Client(async (tool, args) => {
    assert.deepEqual([tool, args.view, args.afterPosition], ['t3_thread_read', 'activity', 0])
    return { isError: false, content: [], structuredContent: {
      thread: { threadId: 'ticket', projectId: 'app', title: 'Build', status: 'completed', archived: false,
        settled: false, pendingRequestCount: 0, providerInstanceId: 'codex', model: 'model', updatedAt: at },
      items: [{ ...item, sourceThreadId: 'private', visibility: 'inherited', position: 1 }, item],
      earlierPosition: null, nextPosition: 2, hasMore: false,
    } }
  }, async () => {})
  const page = await client.read('ticket', { limit: 10, afterPosition: 0 })
  assert.deepEqual(page.items, [item])
  assert.equal(page.nextPosition, 2)
  assert.equal(publicThreadUrl('[Build](t3-thread://v2/env/ticket)'), 't3-thread://v2/env/ticket')
  assert.equal(publicThreadUrl('[Build](javascript:alert(1))'), null)
})
