import assert from 'node:assert/strict'
import test from 'node:test'
import { clientsRecordCreateArgumentsHash } from '@nessie/runtime'
import { canonicalClientsManagement } from './clients-write-target.js'
import { createToolEffectLedger } from './tool-effect-ledger.js'

test('a CRM create seals exact canonical arguments in its committed server dispatch before execution', async () => {
  const rows = new Map<string, Record<string, unknown>>()
  const prisma = { runToolEffect: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      const row = data[0]!
      if (rows.has(String(row.toolCallId))) return { count: 0 }
      rows.set(String(row.toolCallId), { ...row, id: 'server-generated-effect-id', result: null })
      return { count: 1 }
    },
    findUnique: async ({ where }: { where: { runId_toolCallId: { toolCallId: string } } }) =>
      rows.get(where.runId_toolCallId.toolCallId) ?? null,
    updateMany: async ({ where, data }: { where: { toolCallId: string }; data: Record<string, unknown> }) => {
      Object.assign(rows.get(where.toolCallId)!, data); return { count: 1 }
    },
  } }
  const args = { action: 'create', object: { kind: 'businesses' }, record: { authorityVersion: 'v1',
    schemaVersion: 'nessie_crm_revision_6c1234f93521b86e87405d79a0536c182edf40b213673d5829aec1f570c98a62',
    values: { name: 'Café z fotky' } } }
  const canonical = canonicalClientsManagement('clients_crm_record_write', args).input
  let calls = 0
  const ledger = createToolEffectLedger(prisma as never, { runId: 'run-1', normalizeToolName: name => name,
    isExternalDispatch: () => false }, { executeTool: async toolName => {
    calls += 1
    assert.equal(rows.get('provider-call')?.state, 'dispatched')
    assert.equal(rows.get('provider-call')?.argumentsHash, clientsRecordCreateArgumentsHash(canonical),
      'the API verifies the decoded canonical body, not its model-facing revision reference')
    assert.notEqual(rows.get('provider-call')?.argumentsHash, clientsRecordCreateArgumentsHash(args))
    return { inputSummary: '', output: 'original result', success: true, toolName }
  } })
  await ledger.executeTool('clients_crm_record_write', args, 'provider-call')
  const replay = await ledger.executeTool('clients_crm_record_write', { ...args,
    record: { ...args.record, values: { name: 'Changed' } } }, 'provider-call')
  assert.equal(calls, 1, 'a provider id collision cannot dispatch another body')
  assert.equal(replay.output, 'original result')
})
