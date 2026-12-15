import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { PrismaClient } from '@prisma/client'
import type { AgentAccessScope } from '@prisma/client'
import type { McpTask, McpToolResult } from '@nessie/mcp-client'
import type { AuthorizedActionContext, CrmBulkTask, CrmField } from '@nessie/schemas'
import { CustomerProviderError } from '@nessie/team-admin'

import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createCrmRecordService } from '../src/services/comms/crm-records/service.js'
import { CrmRecordError, type CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const field = (key: string, type: CrmField['type'], extra: Partial<CrmField> = {}): CrmField => ({
  key, label: key, description: '', type, multiple: false, required: key === 'name', readOnly: false,
  custom: key !== 'name', archivable: key !== 'name', options: [], hasDefault: false, ...extra,
})

dbTest('public MCP bulk-upserts CRM rows under one revision and reads the task back', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const userId = randomUUID()
  const externalOrgId = `mcp-crm-bulk-org-${suffix}`
  const organization = await prisma.organization.create({ data: { externalOrgId } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'CRM bulk' } })
  const team = await prisma.team.create({ data: { projectId: project.id,
    externalOrgId, externalTeamId: `mcp-crm-bulk-team-${suffix}` } })
  const authority = await prisma.commsCrmAuthority.create({ data: {
    organizationId: organization.id, teamId: team.id, provider: 'deepcrm', connectionRef: 'mcp-crm-bulk',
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
      uoaIdentity: { subject: `mcp-crm-bulk-person-${suffix}`, organizationId: externalOrgId,
        teamId: team.externalTeamId!, tokenVersion: 1 } },
  }
  const schemaVersion = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
  const bulkCalls: Array<Parameters<NonNullable<CrmRecordProvider['bulkUpsert']>>[0]> = []
  const taskId = randomUUID()
  const queued: CrmBulkTask = { taskId, status: 'working', createdAt: '2026-12-01T10:00:00.000Z',
    lastUpdatedAt: '2026-12-01T10:00:00.000Z', pollIntervalMs: 2000 }
  const unexpected = async () => { throw new Error('Unexpected single-record write') }
  const provider: CrmRecordProvider = {
    schema: async () => ({ objectId: 'person-object', objectType: 'person', nameField: 'name', schemaVersion,
      fields: [field('name', 'text'), field('email', 'email', { config: { nativeUnique: true } }),
        field('city', 'text'), field('company', 'reference', { config: { nativeUnique: false } })] }),
    list: async () => ({ records: [], nextCursor: null }),
    get: unexpected, create: unexpected, update: unexpected, delete: unexpected, restore: unexpected,
    defineField: unexpected, updateField: unexpected, archiveField: unexpected,
    bulkUpsert: async input => { bulkCalls.push(input); return queued },
  }
  let taskStatus: McpTask['status'] = 'working'
  const taskReads: string[] = []
  const records = createCrmRecordService({ prisma, encryptionKeyRing: 'isolated-crm-bulk-key',
    secretResolver: { resolve: async () => null },
    deepCrm: { mcpUrl: 'https://crm.example.test/mcp', identity: null },
    resolveProvider: async () => provider,
    resolveTaskCall: input => {
      assert.equal(input.authority.id, authority.id)
      return {
        get: async id => {
          taskReads.push(`get:${id}`)
          if (id !== taskId) throw new CustomerProviderError('UPSTREAM_ERROR', 'refused', undefined, 'NOT_FOUND')
          return { taskId, status: taskStatus, ttl: null, createdAt: queued.createdAt,
            lastUpdatedAt: '2026-12-01T10:00:05.000Z', pollInterval: 2000 }
        },
        result: async id => {
          taskReads.push(`result:${id}`)
          return { isError: false, content: [], structuredContent: { created: 1, updated: 1,
            failed: [{ index: 2, code: 'VALIDATION_FAILED', message: 'email is not valid' }] } } as McpToolResult
        },
      }
    } })
  const connect = async (scopes: AgentAccessScope[]) => {
    const context = { actorContext: actor, prisma, scopes, clients: { crm: { records } } } as unknown as McpToolContext
    const server = buildNessieMcpServer({ teams: [{ home: true, teamId: team.id, projectId: project.id,
      name: team.id }], contextIn: async () => ({ context }) })
    const client = new Client({ name: 'crm-bulk-mcp-test', version: '1' })
    const [caller, service] = InMemoryTransport.createLinkedPair()
    await server.connect(service)
    await client.connect(caller)
    t.after(async () => { await client.close(); await server.close() })
    return async (name: string, args: Record<string, unknown>) => {
      const response = await client.callTool({ name: `nessie_clients_crm_${name}`, arguments: args })
      return JSON.parse((response.content as { text: string }[])[0]!.text)
    }
  }
  const call = await connect(['clients_read', 'clients_write'])
  const scope = { kind: 'contacts' }
  const readRevisions = { ...scope, revisionsOnly: true }

  const revisions = await call('schema_get', readRevisions)
  assert.deepEqual(Object.keys(revisions).sort(), ['authorityId', 'authorityVersion', 'objectId', 'objectType',
    'provider', 'schemaVersion', 'teamId'], 'only revisions, never the fields')
  assert.equal(revisions.authorityVersion, authority.updatedAt.toISOString())
  assert.equal(revisions.schemaVersion, `nessie_crm_revision_${schemaVersion}`)

  const rows = [{ name: 'Ada', email: 'ada@example.test' }, { name: 'Bo', email: 'bo@example.test', city: 'Brno' },
    { name: 'Cy', email: 'not-an-address@example.test' }]
  const upsert = { authorityVersion: revisions.authorityVersion, schemaVersion: revisions.schemaVersion,
    matchField: 'email', rows, idempotencyKey: randomUUID() }
  const refusedWith = async (changes: Record<string, unknown>, code: string, rowIndex?: number) => {
    const refused = await call('records_bulk_upsert', { ...scope, upsert: { ...upsert, ...changes } })
    assert.equal(refused.code, code)
    if (rowIndex !== undefined) assert.deepEqual(refused.details, { rowIndex })
  }
  await refusedWith({ authorityVersion: new Date(0).toISOString() }, 'CRM_AUTHORITY_CHANGED')
  await refusedWith({ schemaVersion: `nessie_crm_revision_${'0'.repeat(64)}` }, 'CRM_SCHEMA_CHANGED')
  await refusedWith({ matchField: 'name' }, 'CRM_MATCH_FIELD_INVALID')
  await refusedWith({ rows: [rows[0], { name: 'No key' }] }, 'CRM_MATCH_VALUE_REQUIRED', 1)
  await refusedWith({ rows: [rows[0], rows[1], { ...rows[2], company: { objectId: 'x', recordId: 'y' } }] },
    'CRM_BULK_REFERENCE_UNSUPPORTED', 2)
  await refusedWith({ rows: [{ ...rows[0], secret_unknown: 'x' }] }, 'CRM_FIELD_NOT_WRITABLE', 0)
  await refusedWith({ rows: [{ email: 'no-name@example.test' }] }, 'CRM_FIELD_REQUIRED', 0)
  assert.equal(bulkCalls.length, 0, 'nothing reaches the CRM until every row holds')

  const reader = await connect(['clients_read'])
  assert.equal((await reader('records_bulk_upsert', { ...scope, upsert })).scope, 'clients_write')

  const started = await call('records_bulk_upsert', { ...scope, upsert })
  assert.deepEqual(started, { task: queued, result: null })
  assert.deepEqual(bulkCalls, [{ matchField: 'email', rows, idempotencyKey: upsert.idempotencyKey }])
  const moved = await prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: authority.id } })
  assert.ok(moved.updatedAt > authority.updatedAt, 'the whole upsert takes one revision step')
  assert.equal((await call('schema_get', readRevisions)).authorityVersion, moved.updatedAt.toISOString())
  await refusedWith({}, 'CRM_AUTHORITY_CHANGED')
  const audit = await prisma.auditLog.findMany({ where: { organizationId: organization.id,
    action: 'comms.crm.records_bulk_upserted' } })
  assert.equal(audit.length, 1)
  assert.equal(audit[0]!.resourceId, taskId)
  assert.doesNotMatch(JSON.stringify(audit[0]), /ada@example\.test|Brno/u, 'audit names fields, never values')

  assert.deepEqual(await call('records_bulk_status_get', { ...scope, taskId }), {
    task: { ...queued, lastUpdatedAt: '2026-12-01T10:00:05.000Z' }, result: null })
  assert.deepEqual(taskReads, [`get:${taskId}`], 'a running task has no result to read')
  taskStatus = 'completed'
  const done = await call('records_bulk_status_get', { ...scope, taskId })
  assert.equal(done.task.status, 'completed')
  assert.deepEqual(done.result, { created: 1, updated: 1, failedCount: 1,
    failed: [{ index: 2, code: 'VALIDATION_FAILED', message: 'email is not valid' }] })
  assert.equal((await call('records_bulk_status_get', { ...scope, taskId: randomUUID() })).code,
    'CRM_TASK_NOT_FOUND')

  const agent = { ...actor, actor: { ...actor.actor, actorType: 'agent' as const } }
  await assert.rejects(records.bulkUpsert(agent, { kind: 'contacts', provider: 'deepcrm', teamId: team.id },
    { ...upsert, authorityVersion: moved.updatedAt.toISOString(), schemaVersion }),
  (error: unknown) => error instanceof CrmRecordError && error.code === 'CRM_UNAUTHORIZED')
  await assert.rejects(records.bulkUpsert(actor, { kind: 'contacts', provider: 'hubspot', teamId: team.id },
    { ...upsert, authorityVersion: moved.updatedAt.toISOString(), schemaVersion }),
  (error: unknown) => error instanceof CrmRecordError && error.code === 'CRM_BULK_UNSUPPORTED')
  assert.equal(bulkCalls.length, 1)
})
