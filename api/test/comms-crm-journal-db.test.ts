import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createCrmJournalService } from '../src/services/comms/crm-records/journal.js'
import { createDeepCrmAuthorityProvider } from '../src/services/comms/crm-records/deepcrm-authority.js'
import type { DeepCrmHumanCall } from '@nessie/mcp-manage'
import { createCrmRelationService } from '../src/services/comms/crm-records/relations.js'
import { createCrmObjectDefinitionService } from '../src/services/comms/crm-records/object-definition.js'
import { connectCrmConfirmationFixture } from './mcp-crm-confirmation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('journal confirmation reauthorizes the exact human, team, object, record and schema', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: {
    name: 'Journal test', externalOrgId: `journal-org-${suffix}`,
  } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Journal test' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Journal test',
    externalOrgId: organization.externalOrgId, externalTeamId: `journal-team-${suffix}` } })
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: organization.id, teamId: team.id,
    provider: 'deepcrm', connectionRef: 'journal-fixture', externalOrgId: organization.externalOrgId!, externalTeamId: team.externalTeamId,
    objectType: 'person', displayNameAttribute: 'name' } })
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: suffix, uoaTeamRoles: { [team.externalTeamId!]: 'admin' },
      uoaIdentity: { subject: `journal-human-${suffix}`, organizationId: organization.externalOrgId!,
        teamId: team.externalTeamId!, tokenVersion: 1 } },
  }
  const recordId = randomUUID()
  let readable = true
  let changedSchema = false
  let redirected = false
  const calls: { tool: string; args: Record<string, unknown>; continuation: unknown }[] = []
  const ok = (structuredContent: Record<string, unknown>) => ({ content: [], structuredContent })
  const call: DeepCrmHumanCall = async (tool, args, continuation) => {
    calls.push({ tool, args, continuation })
    if (tool === 'crm_schema_get') return args.object_type ? ok({
      id: `${args.object_type}-object`, slug: args.object_type, primary_attribute: 'name', archived_at: null,
      attributes: [{ slug: 'name', name: changedSchema ? 'Full name' : 'Name', type: 'text',
        description: '', value_source: 'stored', config: {}, archived_at: null },
        ...(args.object_type === 'person' ? [{ slug: 'company', name: 'Company', type: 'record_reference',
          value_source: 'stored', archived_at: null,
          config: { objectTypes: ['company'], relationTypeSlug: 'works_at' } }] : [])],
    }) : ok({ schema_version: changedSchema ? 2 : 1,
      relation_types: [{ id: 'employment', slug: 'works_at', forward_name: 'works at', inverse_name: 'employs',
        from_object_type: 'person', to_object_type: 'company', cardinality: 'many_to_one', archived_at: null }],
      object_types: ['person', 'company'].map(slug => ({ id: `${slug}-object`, slug,
        plural_name: slug, primary_attribute: 'name' })) })
    if (tool === 'crm_record_get') {
      const person = args.id === recordId || args.id === 'merged-record'
      return readable ? ok({ record: { id: redirected ? 'merged-record' : args.id,
        object_type: person ? 'person' : 'company', display_name: person ? 'Casey' : 'Native company',
        version: 1, data: { name: 'Casey', ...(person ? { company: null } : {}) }, redacted_attributes: [] },
      }) : { ...ok({ code: 'POLICY_DENIED' }), isError: true }
    }
    if (tool === 'crm_note_add') return continuation ? ok({ record: { id: 'note-1' } }) : {
      content: [], resultType: 'input_required', requestState: 'journal-confirmation',
      inputRequests: { confirm: { method: 'elicitation/create', params: { message: 'Save the note?',
        requestedSchema: { type: 'object', properties: { confirmed: { type: 'boolean' } }, required: ['confirmed'] },
      } } },
    }
    if (tool === 'crm_link') return continuation ? ok({ id: 'link-1' }) : {
      content: [], resultType: 'input_required', requestState: 'relation-confirmation',
      inputRequests: { confirm: { method: 'elicitation/create', params: { message: 'Link these records?',
        requestedSchema: { type: 'object', properties: { confirmed: { type: 'boolean' } }, required: ['confirmed'] },
      } } },
    }
    throw new Error(`Unexpected journal tool ${tool}`)
  }
  const provider = createDeepCrmAuthorityProvider({ call, mapping: null, protectedFields: [] })
  const deps = { prisma, encryptionKeyRing: 'journal-test-key',
    secretResolver: { resolve: async () => null },
    deepCrm: { mcpUrl: 'https://deepcrm.example.test/mcp', identity: null },
    resolveAuthorityProvider: async () => provider }
  const service = createCrmJournalService(deps)
  const mcp = await connectCrmConfirmationFixture(t, prisma, () => actor, { journal: service,
    objects: createCrmObjectDefinitionService(deps), relations: createCrmRelationService(deps) })
  const scope = { provider: 'deepcrm' as const, teamId: team.id, objectId: 'person-object', recordId }
  const schema = await (await provider.record(scope.objectId)).schema()
  const input = { authorityVersion: authority.updatedAt.toISOString(), schemaVersion: schema.schemaVersion,
    entry: { kind: 'note' as const, title: 'Agenda', body: 'Send before the meeting.',
      occurredAt: '2026-11-04T12:00:00Z', idempotencyKey: randomUUID() } }
  const pending = await service.write(actor, scope, input)
  assert.equal(pending.state, 'confirmation')
  if (pending.state !== 'confirmation') return
  const before = calls.length
  for (const family of ['object', 'relation']) assert.equal((await mcp.call('confirm', { target: family,
    ...(family === 'relation' ? { objectId: scope.objectId, recordId } : {}),
    confirmation: { continuation: pending.continuation, confirmed: true },
  })).code, 'CRM_CONFIRMATION_INVALID', 'a sealed journal token cannot substitute another family')
  mcp.scopes(['clients_read'])
  assert.equal((await mcp.call('confirm', { target: 'journal', objectId: scope.objectId, recordId,
    confirmation: { continuation: pending.continuation, confirmed: true } })).scope, 'clients_write')
  mcp.scopes(['clients_read', 'clients_write'])
  await assert.rejects(service.read(actor, { ...scope, teamId: randomUUID() }, 'timeline', { limit: 20 }),
    /CRM_SCOPE_NOT_FOUND/)
  await assert.rejects(service.confirm({ ...actor, actionContext: { ...actor.actionContext, uoaTeamRoles: {} } },
    scope, pending.continuation), /CRM_SCOPE_NOT_FOUND/)
  await assert.rejects(service.confirm({ ...actor, actor: { ...actor.actor, actorId: randomUUID() } },
    scope, pending.continuation), /CRM_CONFIRMATION_INVALID/)
  await assert.rejects(service.confirm(actor, { ...scope, recordId: randomUUID() }, pending.continuation),
    /CRM_CONFIRMATION_INVALID/)
  assert.equal(calls.length, before, 'Cross-team, revoked and substituted requests reached DeepCRM')
  readable = false
  await assert.rejects(service.confirm(actor, scope, pending.continuation), /CRM_UNAUTHORIZED/)
  readable = true
  changedSchema = true
  await assert.rejects(service.confirm(actor, scope, pending.continuation), /CRM_SCHEMA_CHANGED/)
  changedSchema = false
  redirected = true
  await assert.rejects(service.confirm(actor, scope, pending.continuation), /CRM_RECORD_CHANGED/)
  redirected = false
  assert.equal(calls.filter(row => row.tool === 'crm_note_add').length, 1)
  assert.deepEqual(await mcp.call('confirm', { target: 'journal', objectId: scope.objectId, recordId,
    confirmation: { continuation: pending.continuation, confirmed: true } }), { state: 'done' })
  const writes = calls.filter(row => row.tool === 'crm_note_add')
  assert.deepEqual(writes[0]?.args, writes[1]?.args)
  assert.deepEqual(writes[1]?.continuation, {
    requestState: 'journal-confirmation', inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
  })
  const relation = { authorityVersion: authority.updatedAt.toISOString(),
    schemaVersion: (await provider.catalog()).schemaVersion, relationId: 'employment', direction: 'from',
    targetObjectId: 'company-object', targetRecordId: 'company-1', operation: 'link', confirmed: true }
  const link = await mcp.call('relation_write', { objectId: scope.objectId, recordId, relation })
  assert.equal(link.state, 'confirmation')
  const confirmation = { continuation: link.continuation, confirmed: true }
  assert.equal((await mcp.call('confirm', { target: 'relation', objectId: scope.objectId, recordId: 'another-record',
    confirmation })).code, 'CRM_CONFIRMATION_INVALID')
  assert.equal(calls.filter(row => row.tool === 'crm_link').length, 1)
  assert.deepEqual(await mcp.call('confirm', { target: 'relation', objectId: scope.objectId, recordId, confirmation }),
    { state: 'done' })
  const links = calls.filter(row => row.tool === 'crm_link')
  assert.deepEqual(links[0]?.args, links[1]?.args)
  assert.deepEqual(links[1]?.continuation, { requestState: 'relation-confirmation',
    inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } } })
})
