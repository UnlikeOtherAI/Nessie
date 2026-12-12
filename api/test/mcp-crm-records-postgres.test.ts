import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PrismaClient } from '@prisma/client'
import type { AgentAccessScope } from '@prisma/client'
import type { AuthorizedActionContext, CrmField, CrmRecord } from '@nessie/schemas'
import { redactDetectedSecrets } from '@nessie/schemas'

import { buildNessieMcpServer, nessieMcpTools } from '../src/mcp/server.js'
import { clientsCrmTools } from '../src/mcp/tools/clients-crm.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createCrmRecordService } from '../src/services/comms/crm-records/service.js'
import type { CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('the bounded CRM surface exposes typed product actions without native forwarding or approval bypass', () => {
  const tools = clientsCrmTools()
  assert.equal(tools.length, 25)
  assert.ok(tools.every(tool => !/tool_call/u.test(tool.name)))
  const confirmation = tools.find(tool => tool.name === 'nessie_clients_crm_record_confirm')!
  assert.deepEqual(Object.keys(confirmation.inputSchema).sort(), ['confirmation', 'kind', 'objectId'])
  for (const family of ['object', 'relation', 'journal']) {
    const tool = tools.find(entry => entry.name === `nessie_clients_crm_${family}_confirm`)!
    assert.equal(tool.effect, 'write')
    assert.deepEqual(Object.keys(tool.inputSchema).sort(), family === 'object' ? ['confirmation']
      : ['confirmation', 'objectId', 'recordId'])
    assert.equal(tool.inputSchema.confirmation!.safeParse({ continuation: 'opaque', confirmed: false }).success, false)
    assert.equal(tool.inputSchema.confirmation!.safeParse({ continuation: 'opaque', confirmed: true,
      tool: 'crm_record_delete', args: {} }).success, false)
  }
  assert.ok(tools.every(tool => !('teamId' in tool.inputSchema) && !('provider' in tool.inputSchema)))
  assert.ok(tools.some(tool => tool.name === 'nessie_clients_crm_catalog_get' && tool.effect === 'read'))
  assert.ok(tools.some(tool => tool.name === 'nessie_clients_crm_record_update' && tool.effect === 'write'))
  for (const operation of ['delete', 'restore']) {
    const tool = tools.find(entry => entry.name === `nessie_clients_crm_record_${operation}`)!
    assert.equal(tool.openWorld, true)
    assert.equal(tool.inputSchema.record!.safeParse({ authorityVersion: 'v1', schemaVersion: 's1',
      version: '1', confirmed: false }).success, false)
  }
  const create = tools.find(tool => tool.name === 'nessie_clients_crm_record_create')!
  assert.equal(create.inputSchema.record!.safeParse({ authorityVersion: 'v1', schemaVersion: 's1',
    values: { name: 'Missing key' } }).success, false, 'new public creates require a stable caller UUID')
})

dbTest('public MCP edits typed records with team, scope and version checks', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const userId = randomUUID()
  const externalOrgId = `mcp-crm-org-${suffix}`
  const organization = await prisma.organization.create({ data: { externalOrgId } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'CRM test' } })
  const team = await prisma.team.create({ data: { projectId: project.id,
    externalOrgId, externalTeamId: `mcp-crm-team-${suffix}` } })
  const hiddenTeam = await prisma.team.create({ data: { projectId: project.id,
    externalOrgId, externalTeamId: `mcp-crm-hidden-${suffix}` } })
  const connectedTeam = await prisma.team.create({ data: { projectId: project.id,
    externalOrgId, externalTeamId: `mcp-crm-connected-${suffix}` } })
  const authority = await prisma.commsCrmAuthority.create({ data: {
    organizationId: organization.id, teamId: team.id, provider: 'deepcrm', connectionRef: 'mcp-crm-test',
    externalOrgId, externalTeamId: team.externalTeamId, objectType: 'person', displayNameAttribute: 'name',
  } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: suffix, uoaTeamRoles: { [team.externalTeamId!]: 'member' },
      uoaIdentity: { subject: `mcp-crm-person-${suffix}`, organizationId: externalOrgId,
        teamId: team.externalTeamId!, tokenVersion: 1 } },
  }
  const field = (key: string, type: CrmField['type']): CrmField => ({
    key, label: key, description: '', type, multiple: false, required: key === 'name', readOnly: false,
    custom: key !== 'name', archivable: key !== 'name', options: [], hasDefault: false,
  })
  const rows = new Map<string, CrmRecord>()
  const readTeams: string[] = []
  let nativeWrites = 0
  const schemaVersion = '6c1234f93521b86e87405d79a0536c182edf40b213673d5829aec1f570c98a62'
  const provider: CrmRecordProvider = {
    schema: async () => ({ objectId: 'company-object', objectType: 'company', nameField: 'name',
      schemaVersion, fields: [field('name', 'text'), field('opening_hours', 'hours')] }),
    list: async () => ({ records: [...rows.values()], nextCursor: null }),
    get: async id => { const row = rows.get(id); assert.ok(row); return row },
    create: async values => {
      nativeWrites += 1
      if (values.name === 'Native approval') return { state: 'approval_required' }
      rows.set('cafe', { id: 'cafe', displayName: String(values.name), version: '1', values, redactedKeys: [] })
      return { state: 'done', recordId: 'cafe' }
    },
    update: async (id, values) => {
      nativeWrites += 1
      const row = rows.get(id); assert.ok(row)
      rows.set(id, { ...row, version: '2', values: { ...row.values, ...values } })
      return { state: 'done', recordId: id }
    },
    defineField: async () => { throw new Error('Unexpected schema write') },
    updateField: async () => { throw new Error('Unexpected schema write') },
    archiveField: async () => { throw new Error('Unexpected schema write') },
  }
  const records = createCrmRecordService({ prisma, encryptionKeyRing: 'isolated-crm-mcp-key',
    secretResolver: { resolve: async () => null },
    deepCrm: { mcpUrl: 'https://crm.example.test/mcp', identity: null },
    resolveProvider: async input => { readTeams.push(input.authority.teamId); return provider } })
  const connect = async (scopes: AgentAccessScope[]) => {
    const context = { actorContext: actor, prisma, scopes, clients: { crm: { records } } } as unknown as McpToolContext
    const server = buildNessieMcpServer({ teams: [team, connectedTeam].map(selected => ({ home: selected.id === team.id,
      teamId: selected.id, projectId: project.id, name: selected.id })), contextIn: async selected => {
      assert.equal(selected?.teamId, team.id)
      return { context }
    } })
    const client = new Client({ name: 'crm-record-mcp-test', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    await server.connect(service)
    await client.connect(caller)
    t.after(async () => { await client.close(); await server.close() })
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name: `nessie_clients_crm_${name}`,
        arguments: { teamId: team.id, ...args } })
      return { isError: Boolean(response.isError),
        payload: JSON.parse((response.content as { text: string }[])[0]!.text) }
    }
    return { client, call }
  }
  const { call } = await connect(['clients_read', 'clients_write'])
  const recordTools = nessieMcpTools().filter(tool => tool.name.startsWith('nessie_clients_crm_'))
    .filter(tool => !tool.name.startsWith('nessie_clients_crm_suggestion_'))
  assert.equal(recordTools.length, 36)
  const selected = { kind: 'businesses', objectId: 'company-object' }
  const schema = (await call('schema_get', selected)).payload
  assert.notEqual(redactDetectedSecrets(schemaVersion), schemaVersion, 'raw fingerprints reproduce the live mask')
  assert.equal(redactDetectedSecrets(schema.schemaVersion), schema.schemaVersion)
  assert.equal(schema.authorityVersion, authority.updatedAt.toISOString())
  assert.equal(schema.fields.find((entry: CrmField) => entry.key === 'opening_hours').type, 'hours')
  const weekday = { state: 'intervals', intervals: [{ start: 480, end: 1020, endDayOffset: 0 }] }
  const hours = { timeZone: 'Europe/London', exceptions: [], weekly: {
    mon: weekday, tue: weekday, wed: weekday, thu: weekday, fri: weekday,
    sat: { state: 'intervals', intervals: [{ start: 540, end: 960, endDayOffset: 0 }] },
    sun: { state: 'closed', intervals: [] },
  } }
  const createInput = { ...selected, record: { idempotencyKey: randomUUID(),
    authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
    values: { name: 'Falkirk test café', opening_hours: hours } } }
  const created = await call('record_create', createInput)
  assert.equal(created.isError, false, JSON.stringify(created.payload))
  assert.equal(created.payload.recordId, 'cafe')
  const read = await call('record_get', { ...selected, recordId: 'cafe' })
  assert.deepEqual(read.payload.record.values.opening_hours, hours)
  assert.deepEqual((await call('record_create', createInput)).payload, created.payload,
    'exact create replay reads the accepted record after canonical finish changed its cache revision')
  assert.equal(nativeWrites, 1)
  const changedSchema = await call('record_update', { ...selected, recordId: 'cafe',
    record: { authorityVersion: read.payload.schema.authorityVersion,
      schemaVersion: `${schema.schemaVersion.slice(0, -1)}3`, version: '1', values: { name: 'Changed schema' } } })
  assert.equal(changedSchema.payload.code, 'CRM_SCHEMA_CHANGED')
  assert.equal(nativeWrites, 1, 'a tampered public revision still cannot write')
  const invalidContinuation = await call('record_confirm', { ...selected,
    confirmation: { continuation: 'not-a-sealed-native-decision', confirmed: true } })
  assert.equal(invalidContinuation.payload.code, 'CRM_CONFIRMATION_INVALID')
  assert.equal(nativeWrites, 1)
  const collision = await call('record_create', { ...createInput, record: { ...createInput.record,
    values: { name: 'Changed payload under accepted key', opening_hours: hours } } })
  assert.equal(collision.payload.code, 'CRM_CREATE_ATTEMPT_CHANGED')
  const stale = await call('record_update', { ...selected, recordId: 'cafe',
    record: { authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
      version: '1', values: { name: 'Stale overwrite' } } })
  assert.equal(stale.payload.code, 'CRM_AUTHORITY_CHANGED')
  assert.equal(nativeWrites, 1)
  const current = read.payload.schema
  const deniedField = await call('record_update', { ...selected, recordId: 'cafe',
    record: { authorityVersion: current.authorityVersion, schemaVersion: current.schemaVersion,
      version: '1', values: { secret_unknown_field: 'must not write' } } })
  assert.equal(deniedField.payload.code, 'CRM_FIELD_NOT_WRITABLE')
  assert.equal(nativeWrites, 1)
  const reader = await connect(['clients_read'])
  const deniedScope = await reader.call('record_update', { ...selected, recordId: 'cafe',
    record: { authorityVersion: current.authorityVersion, schemaVersion: current.schemaVersion,
      version: '1', values: { name: 'Reader must not write' } } })
  assert.equal(deniedScope.payload.scope, 'clients_write')
  assert.equal(nativeWrites, 1)
  const foreign = await call('record_get', { ...selected, recordId: 'cafe', teamId: hiddenTeam.id })
  assert.equal(foreign.payload.code, 'TEAM_NOT_CONNECTED')
  assert.ok(readTeams.every(id => id === team.id))
  const approval = await call('record_create', { ...selected,
    record: { idempotencyKey: randomUUID(), authorityVersion: current.authorityVersion,
      schemaVersion: current.schemaVersion,
      values: { name: 'Native approval' } } })
  assert.deepEqual(approval.payload, { state: 'approval_required' })
  assert.equal(rows.size, 1, 'native approval is not replayed or confirmed by the MCP adapter')
  const standard = await call('record_create', { kind: 'businesses',
    record: { idempotencyKey: randomUUID(), authorityVersion: current.authorityVersion,
      schemaVersion: current.schemaVersion, values: { name: 'Standard mapping café' } } })
  assert.equal(standard.isError, false, JSON.stringify(standard.payload))
  assert.equal(standard.payload.state, 'done', 'a standard kind needs no objectId to create')
})
