import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { CrmWatchWriteSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { createCrmRecordWatchService } from '../src/services/comms/crm-records/watch.js'
import { createDeepCrmAuthorityProvider } from '../src/services/comms/crm-records/deepcrm-authority.js'
import type { DeepCrmHumanCall } from '../src/services/comms/deepcrm-human-call.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('watch settings admit exact records, fence concurrent edits and resume from a fresh cursor', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Watch settings' } })
  const user = await prisma.user.create({ data: {} })
  const other = await prisma.user.create({ data: {} })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Watch settings' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Watch settings' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: org.id, teamId: team.id,
    provider: 'deepcrm', connectionRef: 'watch-fixture', externalOrgId: 'fixture-org', externalTeamId: 'fixture-team',
    objectType: 'person', displayNameAttribute: 'name' } })
  const objectId = randomUUID(), recordId = randomUUID(), mergedRecordId = randomUUID()
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }
  let cursor = '10', readable = true, outage = false, redirected = false, schemaVersion = 1
  const calls: string[] = []
  const ok = (structuredContent: unknown) => ({ content: [], structuredContent })
  const call: DeepCrmHumanCall = async (tool, args) => {
    calls.push(tool)
    if (outage) throw new Error('Upstream unavailable')
    if (tool === 'crm_schema_get') return args.object_type ? ok({ id: objectId, slug: 'person',
      primary_attribute: 'name', archived_at: null, attributes: [{ slug: 'name', name: schemaVersion === 1 ? 'Name' : 'Full name', type: 'text',
        description: '', value_source: 'stored', config: {}, archived_at: null }] })
      : ok({ schema_version: schemaVersion, relation_types: [], object_types: [{ id: objectId, slug: 'person',
        plural_name: 'People', primary_attribute: 'name' }] })
    if (tool === 'crm_record_get') return readable ? ok({ record: { id: redirected ? mergedRecordId : recordId,
      object_type: 'person', display_name: 'Casey', version: 1, data: { name: 'Casey' }, redacted_attributes: [] } })
      : { ...ok({ code: 'POLICY_DENIED' }), isError: true }
    if (tool === 'crm_changes_since') {
      assert.deepEqual(args.record_ids, [recordId])
      return ok({ changes: [], next_cursor: cursor, has_more: false })
    }
    throw new Error(`Unexpected ${tool}`)
  }
  const provider = createDeepCrmAuthorityProvider({ call, mapping: null, protectedFields: [] })
  const service = createCrmRecordWatchService({ prisma, encryptionKeyRing: 'watch-fixture-key',
    secretResolver: { resolve: async () => null }, deepCrm: { mcpUrl: 'https://fixture.invalid/mcp', identity: null },
    resolveAuthorityProvider: async () => provider })
  const scope = { provider: 'deepcrm' as const, teamId: team.id, objectId, recordId }
  const schema = await (await provider.record(objectId)).schema()
  const input = { enabled: true, level: 'any' as const, criteria: '', target: 'me' as const, agentId: null,
    authorityVersion: authority.updatedAt.toISOString(), schemaVersion: schema.schemaVersion, expectedRevision: null }
  assert.equal((await service.get(actor, scope)).watch, null)
  const before = calls.length
  await assert.rejects(service.save(actor, { ...scope, teamId: randomUUID() }, input), /CRM_SCOPE_NOT_FOUND/)
  assert.equal(calls.length, before)
  readable = false
  await assert.rejects(service.save(actor, scope, input), /CRM_UNAUTHORIZED/)
  readable = true; redirected = true
  await assert.rejects(service.save(actor, scope, input), /CRM_RECORD_CHANGED/)
  redirected = false; schemaVersion = 2
  await assert.rejects(service.save(actor, scope, input), /CRM_SCHEMA_CHANGED/)
  schemaVersion = 1
  const saved = (await service.save(actor, scope, input)).watch!
  assert.equal(saved.revision, 1)
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: other.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: other.id, role: 'owner' } })
  const owner = { ...actor, actor: { ...actor.actor, actorId: other.id, roles: ['owner'] } }
  assert.equal((await service.get(owner, scope)).watch, null, 'an owner cannot read another person’s watch')
  await assert.rejects(service.save(owner, scope, { ...input, enabled: false, expectedRevision: 1 }),
    /CRM_WATCH_CHANGED/)

  let row = await prisma.commsCrmRecordWatch.findUniqueOrThrow({ where: { id: saved.id } })
  assert.equal(row.cursor, '10')
  assert.equal(JSON.stringify(row.authorizerOrigin).includes('member'), false)
  await assert.rejects(service.save(actor, scope, input), /CRM_WATCH_CHANGED/)
  outage = true
  const stableScope = { provider: scope.provider, teamId: scope.teamId, recordId }
  const beforePause = calls.length
  const stored = (await service.get(actor, stableScope)).watch!
  assert.equal(stored.id, saved.id)
  assert.equal(stored.objectId, objectId)
  const pauseInput = CrmWatchWriteSchema.parse({ objectId, enabled: false, level: stored.level,
    criteria: stored.criteria, target: stored.target, agentId: stored.agentId, expectedRevision: 1 })
  assert.equal(CrmWatchWriteSchema.safeParse({ ...pauseInput, enabled: true }).success, false)
  const paused = (await service.save(actor, scope, pauseInput)).watch!
  assert.equal(paused.enabled, false)
  assert.equal(calls.length, beforePause, 'cold-load reads and pausing need no native CRM call or metadata')
  outage = false; cursor = '25'
  const resumed = (await service.save(actor, scope, { ...input, expectedRevision: paused.revision })).watch!
  row = await prisma.commsCrmRecordWatch.findUniqueOrThrow({ where: { id: saved.id } })
  assert.equal(row.cursor, '25')
  assert.equal(resumed.enabled, true)
  await assert.rejects(service.save(actor, scope, { ...input, expectedRevision: resumed.revision,
    target: 'agent', agentId: randomUUID() }), /CRM_WATCH_AGENT_UNAVAILABLE/)
  await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
  await assert.rejects(service.get(actor, scope), /CRM_SCOPE_NOT_FOUND/)
})
