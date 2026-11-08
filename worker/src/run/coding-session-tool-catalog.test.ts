import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { codingSessionCatalogOperations, executeCodingSessionCatalogTool } from './coding-session-tool-catalog.js'

const name = 't3_session_command_thread_stop'
const args = { executorId: '38e32aef-a7a4-49c1-95e4-87b38d83f4bf', environmentId: 'env:原本',
  commandId: 'command:český', input: { type: 'thread.stop', commandId: 'command:český', threadId: 'mcp:原本/český' } }
const actor = { tenant: { teamId: 'selected-team' } } as AuthorizedActionContext

test('internal operation groups and dispatcher both require the exact current grant', async () => {
  let calls = 0
  const gateway: CodingSessionToolGateway = { boundTools: new Set([name]), execute: async (_actor, operation, request) => {
    calls++
    assert.equal(operation.name, name)
    assert.equal(request.commandId, args.commandId)
    return { content: [{ type: 'text', text: 'synthetic-admitted-receipt' }], isError: false }
  } }
  const grantedToolIds = new Set<string>()
  assert.deepEqual(codingSessionCatalogOperations(gateway, grantedToolIds), [])
  assert.equal((await executeCodingSessionCatalogTool({ gateway, grantedToolIds, actor, name, args })).success, false)
  assert.equal(calls, 0)
  grantedToolIds.add(name)
  const catalog = codingSessionCatalogOperations(gateway, grantedToolIds)
  assert.equal(catalog.length, 1)
  assert.equal(catalog[0]?.groupId, 't3-execute')
  assert.equal(catalog[0]?.descriptor.toolName, name)
  const first = await executeCodingSessionCatalogTool({ gateway, grantedToolIds, actor, name, args })
  assert.equal(first.success, true)
  assert.deepEqual(await executeCodingSessionCatalogTool({ gateway, grantedToolIds, actor, name, args }), first)
  grantedToolIds.clear()
  assert.equal((await executeCodingSessionCatalogTool({ gateway, grantedToolIds, actor, name, args })).success, false)
  assert.equal(calls, 2)
})
