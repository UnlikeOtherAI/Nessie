import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CrmField, CrmRecord } from '@nessie/schemas'
import { createCrmRecordService } from '../src/services/comms/crm-records/service.js'
import { CrmRecordError, type CrmRecordProvider } from '../src/services/comms/crm-records/provider.js'
import { sweepExpiredCrmCreateChallenges } from '../src/services/comms/crm-records/create-attempt-cleanup.js'
import { clientOpeningHoursJsonSchema } from '../src/services/comms/crm-records/profile-definitions.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const world = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { externalOrgId: `create-org-${suffix}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Create recovery' } })
  const team = await prisma.team.create({ data: { projectId: project.id,
    externalOrgId: organization.externalOrgId, externalTeamId: `create-team-${suffix}` } })
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: organization.id,
    teamId: team.id, provider: 'deepcrm', connectionRef: 'recovery', externalOrgId: organization.externalOrgId,
    externalTeamId: team.externalTeamId, objectType: 'person', displayNameAttribute: 'name' } })
  t.after(async () => {
    await prisma.commsCrmCreateAttempt.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.$disconnect()
  })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: randomUUID(), roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: suffix,
      uoaTeamRoles: { [team.externalTeamId!]: 'member' }, uoaIdentity: { subject: `create-person-${suffix}`,
        tokenVersion: 1, organizationId: organization.externalOrgId!, teamId: team.externalTeamId! } } }
  const field: CrmField = { key: 'name', label: 'Name', description: '', type: 'text', multiple: false,
    required: true, readOnly: false, custom: false, archivable: false, options: [], hasDefault: false }
  const state = { loseNativeResponse: false, readAllowed: true, creates: 0, nativeKeys: [] as string[] }
  const native = new Map<string, CrmRecord>()
  const provider: CrmRecordProvider = { schema: async () => ({ objectId: 'company-object', objectType: 'company',
    nameField: 'name', schemaVersion: 'schema-1', fields: [field] }),
  list: async () => ({ records: [...native.values()], nextCursor: null }),
  get: async id => {
    if (!state.readAllowed) throw new CrmRecordError(403, 'CRM_UNAUTHORIZED')
    const record = [...native.values()].find(row => row.id === id)
    assert.ok(record); return record
  },
  create: async (values, key) => {
    assert.ok(key?.startsWith('nessie:crm:create:'))
    state.nativeKeys.push(key)
    let record = native.get(key)
    if (!record) {
      state.creates += 1
      record = { id: `record-${state.creates}`, displayName: String(values.name), values,
        version: '1', redactedKeys: [] }
      native.set(key, record)
    }
    if (state.loseNativeResponse) { state.loseNativeResponse = false; throw new Error('accepted response lost') }
    return { state: 'done', recordId: record.id }
  },
  update: async () => { throw new Error('unexpected update') },
  defineField: async () => { throw new Error('unexpected define') },
  updateField: async () => { throw new Error('unexpected field update') },
  delete: async () => { throw new Error('unexpected delete') },
      restore: async () => { throw new Error('unexpected restore') },
      archiveField: async () => { throw new Error('unexpected archive') } }
  const service = createCrmRecordService({ prisma, encryptionKeyRing: 'isolated-recovery-key',
    secretResolver: { resolve: async () => null },
    deepCrm: { mcpUrl: 'https://crm.example.test/mcp', identity: null },
    resolveProvider: async () => provider })
  const scope = { kind: 'businesses' as const, provider: 'deepcrm' as const,
    teamId: team.id, objectId: 'company-object' }
  const body = { operation: 'create' as const, authorityVersion: authority.updatedAt.toISOString(),
    schemaVersion: 'schema-1', values: { name: 'Falkirk accepted photo record' }, idempotencyKey: randomUUID() }
  return { prisma, actor, authority, service, scope, body, state, provider }
}

dbTest('lost native and canonical finish responses reconcile the original accepted record', async t => {
  const f = await world(t)
  f.state.loseNativeResponse = true
  await assert.rejects(f.service.write(f.actor, f.scope, f.body), /accepted response lost/)
  const pending = await f.prisma.commsCrmCreateAttempt.findFirstOrThrow({ where: { teamId: f.scope.teamId } })
  assert.equal(pending.state, 'pending')
  assert.equal(f.state.creates, 1)
  const recovered = await f.service.write(f.actor, f.scope, f.body)
  assert.deepEqual(recovered, { state: 'done', recordId: 'record-1' })
  assert.equal(f.state.creates, 1)
  assert.equal(f.state.nativeKeys.length, 2)
  assert.equal(f.state.nativeKeys[0], f.state.nativeKeys[1])
  const bumped = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.notEqual(bumped.updatedAt.toISOString(), f.body.authorityVersion)
  // The caller lost `recovered` after canonical finish. Its exact original body still works.
  assert.deepEqual(await f.service.write(f.actor, f.scope, f.body), recovered)
  assert.equal(f.state.nativeKeys.length, 2, 'completed receipt uses a fresh native read, not another create')
  const receipt = await f.prisma.commsCrmCreateAttempt.findUniqueOrThrow({ where: { id: pending.id } })
  assert.equal(receipt.state, 'done')
  assert.ok(!JSON.stringify(receipt).includes(f.body.values.name), 'receipt stores no CRM field values')
})

dbTest('key reuse cannot change values or target, or turn a stale fresh create into a replay', async t => {
  const f = await world(t)
  await f.service.write(f.actor, f.scope, f.body)
  await assert.rejects(f.service.write(f.actor, f.scope, { ...f.body, values: { name: 'Another café' } }),
    { code: 'CRM_CREATE_ATTEMPT_CHANGED' })
  await assert.rejects(f.service.write(f.actor, { ...f.scope, objectId: 'other-object' }, f.body),
    { code: 'CRM_CREATE_ATTEMPT_CHANGED' })
  await assert.rejects(f.service.write(f.actor, f.scope, { ...f.body, idempotencyKey: randomUUID() }),
    { code: 'CRM_AUTHORITY_CHANGED', createAttemptState: 'not_applied' })
  assert.equal(f.state.creates, 1)
})

dbTest('recovery rechecks current native access and actual authority binding', async t => {
  const f = await world(t)
  await f.service.write(f.actor, f.scope, f.body)
  f.state.readAllowed = false
  await assert.rejects(f.service.write(f.actor, f.scope, f.body), { code: 'CRM_UNAUTHORIZED' })
  f.state.readAllowed = true
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id }, data: { connectionRef: 'switched' } })
  await assert.rejects(f.service.write(f.actor, f.scope, f.body), { code: 'CRM_AUTHORITY_CHANGED' })
  assert.equal(f.state.creates, 1)
})

dbTest('only a proved pre-dispatch refusal releases an attempt; pending native work never does', async t => {
  const f = await world(t)
  await assert.rejects(f.service.write(f.actor, f.scope, { ...f.body, values: { unknown_field: 'invalid' } }),
    { code: 'CRM_FIELD_NOT_WRITABLE', createAttemptState: 'not_applied' })
  assert.equal(f.state.creates, 0)
  const terminal = await f.prisma.commsCrmCreateAttempt.findFirstOrThrow({ where: { teamId: f.scope.teamId } })
  assert.equal(terminal.state, 'not_applied')
  f.state.loseNativeResponse = true
  await assert.rejects(f.service.write(f.actor, f.scope, { ...f.body, idempotencyKey: randomUUID() }),
    error => error instanceof Error && !('createAttemptState' in error))
  assert.equal(f.state.creates, 1)
})

dbTest('a deterministic 400 validation refusal from the provider releases a fresh create attempt', async t => {
  const f = await world(t)
  const originalCreate = f.provider.create
  f.provider.create = async () => { throw new CrmRecordError(400, 'CRM_FIELD_VALUE_INVALID') }
  const firstKey = randomUUID()
  await assert.rejects(f.service.write(f.actor, f.scope, { ...f.body, idempotencyKey: firstKey }),
    { status: 400, code: 'CRM_FIELD_VALUE_INVALID', createAttemptState: 'not_applied' })
  assert.equal(f.state.creates, 0)
  const released = await f.prisma.commsCrmCreateAttempt.findFirstOrThrow({
    where: { teamId: f.scope.teamId, key: `client:${firstKey}` },
  })
  assert.equal(released.state, 'not_applied')
  f.provider.create = originalCreate
})

dbTest('a lost initial challenge returns the same bounded token across cache revision drift', async t => {
  const f = await world(t)
  const create = f.provider.create
  let challenges = 0; let confirmations = 0
  f.provider.create = async (values, key) => {
    challenges += 1
    return { state: 'confirmation', message: 'Confirm this exact café', tool: 'crm_record_create',
      args: { object_type: 'company', data: values, idempotency_key: key }, requestState: 'native-opaque' }
  }
  f.provider.continue = async (_tool, args, continuation) => {
    confirmations += 1
    assert.equal(continuation.inputResponses?.confirm?.action, 'accept')
    return create(args.data as Record<string, unknown>, String(args.idempotency_key))
  }
  const first = await f.service.write(f.actor, f.scope, f.body)
  assert.equal(first.state, 'confirmation')
  const pending = await f.prisma.commsCrmCreateAttempt.findFirstOrThrow({ where: { teamId: f.scope.teamId } })
  assert.ok(pending.pendingToken && !pending.pendingToken.includes(f.body.values.name))
  const recovered = await f.service.write(f.actor, f.scope, f.body)
  assert.deepEqual(recovered, first, 'response loss does not create another challenge or renew expiry')
  assert.equal(challenges, 1); assert.equal(confirmations, 0); assert.equal(f.state.creates, 0)
  await f.prisma.commsCrmAuthority.update({ where: { id: f.authority.id },
    data: { updatedAt: new Date(f.authority.updatedAt.getTime() + 50) } })
  if (recovered.state !== 'confirmation') return
  await assert.rejects(f.service.confirm({ ...f.actor, actor: { ...f.actor.actor, actorId: randomUUID() } },
    f.scope, recovered.continuation), { code: 'CRM_CONFIRMATION_INVALID' })
  const done = await f.service.confirm(f.actor, f.scope, recovered.continuation)
  assert.deepEqual(done, { state: 'done', recordId: 'record-1' })
  assert.equal(confirmations, 1); assert.equal(f.state.creates, 1)
  assert.deepEqual(await f.service.write(f.actor, f.scope, f.body), done)
  const settled = await f.prisma.commsCrmCreateAttempt.findUniqueOrThrow({ where: { id: pending.id } })
  assert.equal(settled.pendingToken, null)
  assert.equal(settled.pendingTokenExpiresAt, null)
})

dbTest('expired pending intent is cleared without deleting its receipt or replaying a mutation', async t => {
  const f = await world(t)
  f.provider.create = async (values, key) => ({ state: 'confirmation', message: 'Confirm', tool: 'crm_record_create',
    args: { object_type: 'company', data: values, idempotency_key: key }, requestState: 'opaque' })
  await f.service.write(f.actor, f.scope, f.body)
  const pending = await f.prisma.commsCrmCreateAttempt.findFirstOrThrow({ where: { teamId: f.scope.teamId } })
  await f.prisma.commsCrmCreateAttempt.update({ where: { id: pending.id },
    data: { pendingTokenExpiresAt: new Date(Date.now() - 1000) } })
  await sweepExpiredCrmCreateChallenges(f.prisma, { organizationId: f.actor.tenant.organizationId })
  const expired = await f.prisma.commsCrmCreateAttempt.findUniqueOrThrow({ where: { id: pending.id } })
  assert.equal(expired.pendingToken, null)
  assert.equal(expired.state, 'awaiting_human')
  await assert.rejects(f.service.write(f.actor, f.scope, f.body), { code: 'CRM_CONFIRMATION_EXPIRED' })
  assert.equal(f.state.creates, 0)
})

dbTest('a lost accepted Confirm reconciles its persisted continuation before unconfirmed-create preflight', async t => {
  const f = await world(t)
  const create = f.provider.create
  let challenges = 0
  const continuations: unknown[] = []
  f.provider.create = async (values, key) => {
    challenges += 1
    return { state: 'confirmation', message: 'Confirm', tool: 'crm_record_create',
      args: { object_type: 'company', data: values, idempotency_key: key }, requestState: 'original-native-state' }
  }
  f.provider.continue = async (_tool, args, continuation) => {
    continuations.push({ args, continuation })
    const done = await create(args.data as Record<string, unknown>, String(args.idempotency_key))
    if (continuations.length === 1) throw new Error('accepted Confirm response lost before canonical finish')
    return done
  }
  const pending = await f.service.write(f.actor, f.scope, f.body)
  if (pending.state !== 'confirmation') throw new Error('Expected confirmation')
  await assert.rejects(f.service.confirm(f.actor, f.scope, pending.continuation), /accepted Confirm response lost/)
  assert.equal((await f.prisma.commsCrmCreateAttempt.findFirstOrThrow({ where: { teamId: f.scope.teamId } })).state,
    'confirming')
  assert.deepEqual(await f.service.write(f.actor, f.scope, f.body), { state: 'done', recordId: 'record-1' })
  assert.equal(challenges, 1, 'unconfirmed preflight must not issue another challenge or renew its expiry')
  assert.equal(continuations.length, 2)
  assert.deepEqual(continuations[0], continuations[1])
  assert.equal(f.state.creates, 1)
})

dbTest('Hours presentation is staged through a native failure and confirmation, then applied on success', async t => {
  const f = await world(t)
  f.actor.actor.roles = ['admin']
  const field = { operation: 'define' as const, authorityVersion: f.body.authorityVersion, schemaVersion: 'schema-1',
    field: { key: 'opening_hours', label: 'Opening hours', description: '', type: 'hours' as const,
      multiple: false, options: [] } }
  f.provider.defineField = async () => { throw new Error('native definition unavailable') }
  await assert.rejects(f.service.write(f.actor, f.scope, field), /native definition unavailable/)
  let authority = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.equal(authority.profileModel, null)
  assert.equal(authority.updatedAt.toISOString(), f.body.authorityVersion)
  f.provider.defineField = async () => ({ state: 'confirmation', message: 'Confirm field', tool: 'crm_attribute_define',
    args: { object_type: 'company', slug: 'opening_hours' }, requestState: 'opaque-field' })
  const pending = await f.service.write(f.actor, f.scope, field)
  authority = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.equal(authority.profileModel, null)
  assert.equal(authority.updatedAt.toISOString(), f.body.authorityVersion)
  assert.equal(pending.state, 'confirmation')
  if (pending.state !== 'confirmation') return
  f.provider.continue = async () => ({ state: 'done' })
  await f.service.confirm(f.actor, f.scope, pending.continuation)
  authority = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.deepEqual((authority.profileModel as { presentations: unknown[] }).presentations,
    [{ objectId: 'company-object', fieldKey: 'opening_hours', type: 'hours', multiple: false, model: 'opening_hours' }])
})

dbTest('a retired HubSpot entry proves no native dispatch without restoring provider writes', async t => {
  const f = await world(t)
  await assert.rejects(f.service.write(f.actor, { ...f.scope, provider: 'hubspot' }, f.body),
    { code: 'CRM_PROVIDER_UNSUPPORTED', createAttemptState: 'not_applied' })
  assert.equal(f.state.creates, 0)
})

dbTest('a late accepted exact native Hours definition completes presentation without defining again', async t => {
  const f = await world(t)
  f.actor.actor.roles = ['admin']
  const before = await f.provider.schema()
  let observed = false; let definitions = 0
  f.provider.schema = async () => ({ ...before, schemaVersion: observed ? 'schema-2' : 'schema-1',
    fields: observed ? [...before.fields, { key: 'opening_hours', label: 'Opening hours', description: '',
      type: 'json', multiple: false, required: false, readOnly: true, custom: true, archivable: true, options: [],
      hasDefault: false, config: { nativeWritable: true, nativeUnique: false,
        schema: clientOpeningHoursJsonSchema() } }] : before.fields })
  f.provider.defineField = async () => {
    observed = true; definitions += 1; throw new Error('accepted field response lost')
  }
  const input = { operation: 'define' as const, authorityVersion: f.body.authorityVersion, schemaVersion: 'schema-1',
    field: { key: 'opening_hours', label: 'Opening hours', description: '', type: 'hours' as const,
      multiple: false, options: [] } }
  await assert.rejects(f.service.write(f.actor, f.scope, input), /accepted field response lost/)
  await assert.rejects(f.service.write(f.actor, f.scope, { ...input, schemaVersion: 'schema-2',
    field: { ...input.field, label: 'An unrelated field label' } }), { code: 'CRM_FIELD_EXISTS' })
  assert.deepEqual(await f.service.write(f.actor, f.scope, { ...input, schemaVersion: 'schema-2' }), { state: 'done' })
  assert.equal(definitions, 1)
  const authority = await f.prisma.commsCrmAuthority.findUniqueOrThrow({ where: { id: f.authority.id } })
  assert.deepEqual((authority.profileModel as { presentations: unknown[] }).presentations,
    [{ objectId: 'company-object', fieldKey: 'opening_hours', type: 'hours', multiple: false, model: 'opening_hours' }])
})
