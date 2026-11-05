import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import type { DeepCrmMcpIdentityService } from '@nessie/runtime'
import { actorContext, recordingIdentity, UOA_ORG, UOA_TEAM } from '../run/deepcrm.test-support.js'
import { readCrmWatchRecordLabel, type CrmWatchWithAuthority } from './crm-record-watch-feed.js'

test('watch labels bind the human read and distinguish terminal records from denied or invalid answers', async () => {
  const watch = { id: randomUUID(), recordId: randomUUID(), authority: {
    externalOrgId: UOA_ORG, externalTeamId: UOA_TEAM,
  } } as CrmWatchWithAuthority
  const actor = actorContext({ actor: 'user' })
  const identity: DeepCrmMcpIdentityService = { ...recordingIdentity().identity, humanToolCallHeaders: async input => {
    assert.equal(input.tool, 'crm_record_get')
    assert.deepEqual(input.args, { id: watch.recordId })
    assert.equal(input.identity.subject, actor.actionContext.uoaIdentity?.subject)
    assert.deepEqual(input.team, { externalOrgId: UOA_ORG, externalTeamId: UOA_TEAM })
    assert.equal(input.audience, 'https://fixture.invalid/mcp')
    return { 'X-UOA-Delegation': 'watch-person', 'X-Nessie-Context': 'watch-record-read' }
  } }
  const read = (answer: McpToolResult) => readCrmWatchRecordLabel({ identity,
    mcpUrl: 'https://fixture.invalid/mcp' }, watch, actor, async input => {
    assert.equal(input.toolName, 'crm_record_get')
    assert.deepEqual(input.args, { id: watch.recordId })
    assert.ok(input.transport.transport === 'http')
    assert.equal(input.transport.headers?.['X-UOA-Delegation'], 'watch-person')
    return answer
  })
  const complete = (record: Record<string, unknown>): McpToolResult => ({
    isError: false, content: [], structuredContent: { record },
  })
  assert.equal(await read(complete({ id: watch.recordId, display_name: 'Current business' })), 'Current business')
  for (const code of ['NOT_FOUND', 'ERASED'])
    assert.equal(await read({ isError: true, content: [], structuredContent: { code } }), null)
  for (const code of ['POLICY_DENIED', 'APPROVAL_REQUIRED', 'UNAUTHORIZED'])
    await assert.rejects(read({ isError: true, content: [], structuredContent: { code } }))
  await assert.rejects(read({ isError: false, content: [] }), 'a missing structured response is not a missing record')
  const survivor = { id: randomUUID(), display_name: 'Do not forward this survivor label' }
  await assert.rejects(read(complete(survivor)), /CRM_WATCH_RECORD_MISMATCH/)
  await assert.rejects(read(complete({ ...survivor, redirected_from: randomUUID() })), /CRM_WATCH_RECORD_MISMATCH/)
  assert.equal(await read(complete({ ...survivor, redirected_from: watch.recordId })), null)
})
