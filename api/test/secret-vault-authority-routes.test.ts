import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { toEncryptionKeyRing } from '@nessie/runtime'
import type { AgentCardSpec } from '@nessie/schemas'
import { registerSecretRoutes } from '../src/routes/secrets.js'
import type { RouteDeps } from '../src/routes/types.js'
import { InfisicalVault } from '../src/services/infisical-vault.js'
import { resolveAgentCardSecretPlacements, storeAgentCardSecrets,
  AgentCardSecretPlacementError } from '../src/services/agent-card-secret-placement.js'
import { vaultAuthorityFixture } from './secret-vault-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const value = 'synthetic-secret-value-used-only-in-this-fixture'
const spec = (scopeType: 'personal' | 'team', scopeId?: string): AgentCardSpec => ({
  schemaVersion: 1, title: 'Save a key', actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
  blocks: [{ type: 'secret', key: 'key', label: 'Key', destination: {
    kind: 'vault_secret', name: 'CARD_KEY', scopeType, ...(scopeId ? { scopeId } : {}),
  } }],
})

dbTest('existing Secrets HTTP doors create/list/rotate/revoke and grant metadata with no secret or vault path output', async t => {
  const f = await vaultAuthorityFixture(t)
  const actor = await f.actor()
  const vaultCalls: string[] = []
  t.mock.method(InfisicalVault.prototype, 'put', async (input: Parameters<InfisicalVault['put']>[0]) => {
    assert.equal(input.value, value)
    assert.deepEqual(input.namespace, { organizationId: f.organization.id, scopeType: 'personal', scopeId: f.user.id })
    vaultCalls.push('put')
    return 'infisical://fixture/original-namespace'
  })
  t.mock.method(InfisicalVault.prototype, 'replace', async () => { vaultCalls.push('replace') })
  t.mock.method(InfisicalVault.prototype, 'remove', async () => { vaultCalls.push('remove') })
  const app = Fastify()
  t.after(() => app.close())
  registerSecretRoutes(app, { prisma: f.prisma, requireActorContext: () => actor } as unknown as RouteDeps, f.transport)
  const created = await app.inject({ method: 'POST', url: '/api/secrets', payload: {
    name: 'HTTP_KEY', value, scopeType: 'personal',
  } })
  assert.equal(created.statusCode, 201, created.body)
  const reference = created.json().data.reference as string
  const saved = await f.prisma.secret.findUniqueOrThrow({ where: { reference } })
  assert.equal(saved.ownerUoaSubject, f.user.uoaSub)
  assert.equal(saved.scopeId, f.user.id, 'the namespace UUID never changes to a subject string')
  const listed = await app.inject({ method: 'GET', url: '/api/secrets' })
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.headers['cache-control'], 'no-store')
  assert.equal(listed.json().data.length, 1)
  const grant = await app.inject({ method: 'POST', url: `/api/secrets/${reference}/grants`, payload: {
    principalType: 'user', principalId: f.recipient.id, permissions: ['manage'],
  } })
  assert.equal(grant.statusCode, 200, grant.body)
  assert.equal(grant.json().data.principalUoaSubject, f.recipient.uoaSub)
  const rotated = await app.inject({ method: 'POST', url: `/api/secrets/${reference}/rotate`, payload: { value } })
  const revoked = await app.inject({ method: 'POST', url: `/api/secrets/${reference}/revoke` })
  assert.equal(rotated.statusCode, 200, rotated.body)
  assert.equal(revoked.statusCode, 200, revoked.body)
  assert.equal(revoked.json().data.status, 'revoked')
  assert.deepEqual(vaultCalls, ['put', 'replace', 'remove'])
  for (const response of [created, listed, grant, rotated, revoked]) {
    assert.equal(response.body.includes(value), false)
    assert.equal(response.body.includes('infisical://'), false)
  }
  const audits = await f.prisma.auditLog.findMany({ where: { organizationId: f.organization.id,
    action: { startsWith: 'secret.' } }, select: { metadata: true } })
  assert.equal(audits.length, 4)
  assert.equal(JSON.stringify(audits).includes(value), false)
  assert.equal(JSON.stringify(audits).includes('infisical://'), false)
})

dbTest('HTTP admin cannot rotate private metadata; foreign-team targets and nonhuman grants are refused before vault effects', async t => {
  const f = await vaultAuthorityFixture(t)
  f.state.role = 'admin'
  const actor = await f.actor()
  const privateSecret = await f.secret('PRIVATE', 'personal', f.recipient.id, f.recipient.uoaSub)
  let writes = 0
  t.mock.method(InfisicalVault.prototype, 'replace', async () => { writes++ })
  const app = Fastify()
  t.after(() => app.close())
  registerSecretRoutes(app, { prisma: f.prisma, requireActorContext: () => actor } as unknown as RouteDeps, f.transport)
  const denied = await app.inject({ method: 'POST', url: `/api/secrets/${privateSecret.reference}/rotate`, payload: { value } })
  assert.equal(denied.statusCode, 403, denied.body)
  const foreign = await app.inject({ method: 'POST', url: '/api/secrets', payload: {
    name: 'FOREIGN', value, scopeType: 'team', scopeId: f.sibling.id,
  } })
  assert.equal(foreign.statusCode, 403, foreign.body)
  const agentGrant = await app.inject({ method: 'POST', url: `/api/secrets/${privateSecret.reference}/grants`, payload: {
    principalType: 'agent', principalId: randomUUID(), permissions: ['reveal'],
  } })
  assert.equal(agentGrant.statusCode, 400)
  assert.equal(writes, 0)
})

dbTest('a role removed during a save rolls back the vault candidate and never commits shared metadata', async t => {
  const f = await vaultAuthorityFixture(t)
  f.state.role = 'admin'
  const actor = await f.actor()
  let removals = 0
  t.mock.method(InfisicalVault.prototype, 'put', async () => {
    f.state.role = 'member'
    return 'infisical://fixture/uncommitted'
  })
  t.mock.method(InfisicalVault.prototype, 'remove', async () => { removals++ })
  const app = Fastify()
  t.after(() => app.close())
  registerSecretRoutes(app, { prisma: f.prisma, requireActorContext: () => actor } as unknown as RouteDeps, f.transport)
  const response = await app.inject({ method: 'POST', url: '/api/secrets', payload: {
    name: 'RACING_ROLE', value, scopeType: 'team', scopeId: f.team.id,
  } })
  assert.equal(response.statusCode, 403, response.body)
  assert.equal(removals, 1)
  assert.equal(await f.prisma.secret.count({ where: { organizationId: f.organization.id } }), 0)
})

dbTest('card placement uses the same human admission, pinned subject and final scope/lock checks as Secrets', async t => {
  const f = await vaultAuthorityFixture(t)
  const actor = await f.actor()
  let puts = 0
  t.mock.method(InfisicalVault.prototype, 'put', async () => {
    puts++
    return 'infisical://fixture/card-original-namespace'
  })
  const input = { sourceActor: actor, vaultAuthorityDeps: f.transport, browserCloud: {} as never,
    isOrganizationAdmin: true, organizationId: f.organization.id, teamId: f.team.id,
    userId: f.user.id, secrets: { key: value }, spec: spec('personal') }
  await assert.rejects(resolveAgentCardSecretPlacements(f.prisma, { ...input, sourceActor: undefined }), AgentCardSecretPlacementError)
  await assert.rejects(resolveAgentCardSecretPlacements(f.prisma, { ...input,
    sourceActor: { ...actor, actor: { ...actor.actor, actorType: 'agent' } } }), AgentCardSecretPlacementError)
  assert.equal(puts, 0)
  const placements = await resolveAgentCardSecretPlacements(f.prisma, input)
  assert.equal(puts, 1)
  const storeInput = { sourceActor: actor, organizationId: f.organization.id, userId: f.user.id,
    browserCloud: {} as never, card: { id: randomUUID(), agentId: randomUUID() },
    dashboardCredentials: {} as never, encryptionKeyRing: toEncryptionKeyRing('synthetic-fixture-ring'),
    mcpSecretStore: {} as never, placements, threadId: randomUUID() }
  await assert.rejects(f.prisma.$transaction(tx => storeAgentCardSecrets(tx, { ...storeInput,
    sourceActor: { ...actor, tenant: { ...actor.tenant, teamId: f.sibling.id } } })), AgentCardSecretPlacementError)
  const outcomes = await f.prisma.$transaction(tx => storeAgentCardSecrets(tx, storeInput))
  const saved = await f.prisma.secret.findFirstOrThrow({ where: { organizationId: f.organization.id, name: 'CARD_KEY' } })
  assert.equal(saved.ownerUoaSubject, f.user.uoaSub)
  assert.equal(saved.scopeId, f.user.id)
  assert.equal(JSON.stringify(outcomes).includes(value), false)
  assert.equal(JSON.stringify(outcomes).includes('infisical://'), false)
})

dbTest('a lock created after card preparation closes the metadata door and leaves the card retryable', async t => {
  const f = await vaultAuthorityFixture(t)
  const actor = await f.actor()
  t.mock.method(InfisicalVault.prototype, 'put', async () => 'infisical://fixture/candidate')
  const placements = await resolveAgentCardSecretPlacements(f.prisma, { sourceActor: actor,
    vaultAuthorityDeps: f.transport, browserCloud: {} as never, isOrganizationAdmin: true,
    organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id,
    secrets: { key: value }, spec: spec('personal') })
  await f.secret('CARD_KEY', 'team', f.team.id, null, true)
  await assert.rejects(f.prisma.$transaction(tx => storeAgentCardSecrets(tx, {
    sourceActor: actor, organizationId: f.organization.id, userId: f.user.id,
    browserCloud: {} as never, card: { id: randomUUID(), agentId: randomUUID() },
    dashboardCredentials: {} as never, encryptionKeyRing: toEncryptionKeyRing('synthetic-fixture-ring'),
    mcpSecretStore: {} as never, placements, threadId: randomUUID(),
  })), (error: unknown) => (error as { code: string }).code === 'SECRET_LOCKED_ABOVE')
  assert.equal(await f.prisma.secret.count({ where: { organizationId: f.organization.id, scopeType: 'personal' } }), 0)
})
