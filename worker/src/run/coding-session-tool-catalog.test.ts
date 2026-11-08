import assert from 'node:assert/strict'
import test from 'node:test'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { codingSessionCatalogOperations, executeCodingSessionCatalogTool } from './coding-session-tool-catalog.js'

const name = 't3_session_command_thread_stop'
const args = { executorId: '38e32aef-a7a4-49c1-95e4-87b38d83f4bf', environmentId: 'env:原本',
  commandId: 'command:český', input: { type: 'thread.stop', commandId: 'command:český', threadId: 'mcp:原本/český' } }
const actor = { tenant: { teamId: 'selected-team' } } as AuthorizedActionContext
const grantedScopes = new Set(['coding_sessions_execute'])

test('internal operation groups and dispatcher both require the exact current grant', async () => {
  let calls = 0
  const gateway: CodingSessionToolGateway = {
    boundTools: new Set([name]),
    execute: async (_actor, operation, request) => {
      calls++
      assert.equal(operation.name, name)
      assert.equal(request.commandId, args.commandId)
      return { content: [{ type: 'text', text: 'synthetic-admitted-receipt' }], isError: false }
    },
  }
  const grantedToolIds = new Set<string>()
  const invoke = () => executeCodingSessionCatalogTool({ gateway, grantedToolIds, grantedScopes, actor, name, args })
  assert.deepEqual(codingSessionCatalogOperations(gateway, grantedToolIds, grantedScopes), [])
  assert.equal((await invoke()).success, false)
  assert.equal(calls, 0)
  grantedToolIds.add(name)
  const catalog = codingSessionCatalogOperations(gateway, grantedToolIds, grantedScopes)
  assert.equal(catalog.length, 1)
  assert.equal(catalog[0]?.groupId, 't3-execute')
  assert.equal(catalog[0]?.descriptor.toolName, name)
  const first = await invoke()
  assert.equal(first.success, true)
  assert.deepEqual(await invoke(), first)
  grantedToolIds.clear()
  assert.equal((await invoke()).success, false)
  assert.equal(calls, 2)
})

test('internal refs dispatch requires both its exact tool grant and input-specific scope', async () => {
  const refs = 't3_session_rpc_vcs_listRefs'
  const scopes = new Set(['coding_sessions_read'])
  const tools = new Set([refs])
  let calls = 0
  const gateway: CodingSessionToolGateway = { boundTools: tools, execute: async () => {
    calls++
    return { content: [{ type: 'text', text: 'synthetic refs result' }], isError: false }
  } }
  const invoke = (refresh?: boolean, commandId?: string) => executeCodingSessionCatalogTool({
    gateway, grantedToolIds: tools, grantedScopes: scopes, actor, name: refs,
    args: { executorId: args.executorId, environmentId: args.environmentId,
      input: { cwd: 'C:/synthetic', ...(refresh === undefined ? {} : { refresh }) },
      ...(commandId ? { commandId } : {}) },
  })
  assert.equal(codingSessionCatalogOperations(gateway, tools, scopes)[0]?.groupId, 't3-workspace')
  assert.equal((await invoke()).success, true)
  assert.equal((await invoke(false)).success, true)
  assert.equal((await invoke(true, 'refs:retry')).success, false)
  scopes.clear()
  scopes.add('coding_sessions_execute')
  assert.equal((await invoke(false)).success, false)
  assert.equal((await invoke(true)).success, false)
  assert.equal((await invoke(true, 'refs:retry')).success, true)
  scopes.clear()
  assert.deepEqual(codingSessionCatalogOperations(gateway, tools, scopes), [])
  assert.equal((await invoke(true, 'refs:retry')).success, false)
  assert.equal(calls, 3)
})
