import assert from 'node:assert/strict'
import test from 'node:test'
import type { McpToolResult } from '@nessie/mcp-client'
import { createDeepCrmRecordProvider } from '../src/services/comms/crm-records/deepcrm.js'
import { deepCrmPayload } from '../src/services/comms/crm-records/deepcrm-transport.js'
import { CustomerProviderError } from '@nessie/team-admin'

const objectId = '00000000-0000-4000-8000-000000000001'
const observation = { object_type_id: objectId, schema_version: 7,
  create: 'allowed', observed_at: '2026-11-08T12:00:00.000Z' }
const providerFor = (result: McpToolResult) => createDeepCrmRecordProvider({
  objectType: 'company', protectedFields: [], call: async (tool, args, continuation) => {
    assert.equal(tool, 'crm_record_create_admission')
    assert.deepEqual(args, { object_type: 'company' })
    assert.equal(continuation, undefined)
    return result
  } })

for (const create of ['allowed', 'approval_required', 'denied'] as const) {
  test('canonical create admission preserves native ' + create + ' without reading values or writing', async () => {
    const provider = providerFor({ content: [], structuredContent: { ...observation, create } })
    assert.deepEqual(await provider.createAdmission!(), { objectId, schemaVersion: 7, create,
      observedAt: observation.observed_at })
  })
}

test('create admission validates every native observation field and rejects extra data', async () => {
  for (const patch of [{ object_type_id: 'company' }, { schema_version: -1 }, { schema_version: '7' },
    { schema_version: 1.5 }, { create: true }, { create: 'ready' }, { observed_at: 'yesterday' },
    { observed_at: undefined }, { display_name: 'must-not-leak' }, { data: { amount: 100 } }]) {
    await assert.rejects(providerFor({ content: [], structuredContent: { ...observation, ...patch } })
      .createAdmission!())
  }
})

test('missing admission tool, schema denial and upstream failure stay distinct without changing old reads', async () => {
  for (const code of ['TOOL_NOT_FOUND', 'UNKNOWN_TOOL', 'METHOD_NOT_FOUND']) {
    const result = { content: [], isError: true, structuredContent: { code } }
    await assert.rejects(providerFor(result).createAdmission!(),
      { status: 409, code: 'CRM_CREATE_ADMISSION_UNSUPPORTED' })
    assert.throws(() => deepCrmPayload(result), { status: 502, code: 'CRM_UPSTREAM_ERROR' })
  }
  for (const [native, status, code] of [['POLICY_DENIED', 403, 'CRM_UNAUTHORIZED'],
    ['UNKNOWN_OBJECT_TYPE', 404, 'CRM_RECORD_NOT_FOUND'], ['INTERNAL_ERROR', 502, 'CRM_UPSTREAM_ERROR'],
    ['APPROVAL_REQUIRED', 502, 'CRM_UPSTREAM_ERROR']] as const)
    await assert.rejects(providerFor({ content: [], isError: true, structuredContent: { code: native } })
      .createAdmission!(), { status, code })
  const provider = createDeepCrmRecordProvider({ objectType: 'company', protectedFields: [],
    call: async () => { throw new CustomerProviderError('UNAVAILABLE', 'fixture outage') } })
  await assert.rejects(provider.createAdmission!(), { code: 'UNAVAILABLE' })
})

test('read-only admission never follows an elicitation or invents an object-bound approval observation', async () => {
  await assert.rejects(providerFor({ content: [], resultType: 'input_required',
    requestState: 'must-not-replay', structuredContent: observation }).createAdmission!(),
  { status: 503, code: 'CRM_CREATE_ADMISSION_UNAVAILABLE' })
})
