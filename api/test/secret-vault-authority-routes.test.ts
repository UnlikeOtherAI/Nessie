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
const spec = (scopeType: 'personal' | 'team' | 'project', scopeId?: string): AgentCardSpec => ({
  schemaVersion: 1, title: 'Save a key', actions: [{ key: 'save', label: 'Save', style: 'primary', submits: true }],
  blocks: [{ type: 'secret', key: 'key', label: 'Key', destination: {
    kind: 'vault_secret', name: 'CARD_KEY', scopeType, ...(scopeId ? { scopeId } : {}),
  } }],
})

type VaultRaceChange = 'subject' | 'team' | 'organization' | 'custody' | 'project' | 'lock' | 'role'
const changeDuringVaultWrite = async (
  f: Awaited<ReturnType<typeof vaultAuthorityFixture>>, change: VaultRaceChange, name: string,
) => {
  if (change === 'subject') {
    await f.prisma.user.update({ where: { id: f.user.id }, data: { uoaSub: randomUUID() } })
  } else if (change === 'team') {
    await f.prisma.team.update({ where: { id: f.team.id }, data: { externalTeamId: randomUUID() } })
  } else if (change === 'organization') {
    await f.prisma.organization.update({ where: { id: f.organization.id }, data: { externalOrgId: ' ' } })
  } else if (change === 'custody') {
    await f.prisma.uoaAssuranceCredential.update({ where: { id: f.proofId }, data: { revokedAt: new Date() } })
  } else if (change === 'project') {
    await f.prisma.project.update({ where: { id: f.secondProject.id }, data: { teamId: f.sibling.id } })
  } else if (change === 'role') {
    f.state.role = 'member'
  } else {
    await f.secret(name, 'team', f.team.id, null, true)
  }
}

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
  const created = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
    name: 'HTTP_KEY', value, scopeType: 'personal',
  } })
  assert.equal(created.statusCode, 201, created.body)
  const reference = created.json().data.reference as string
  const saved = await f.prisma.secret.findUniqueOrThrow({ where: { reference } })
  assert.equal(saved.ownerUoaSubject, f.user.uoaSub)
  assert.equal(saved.scopeId, f.user.id, 'the namespace UUID never changes to a subject string')
  const listed = await app.inject({ method: 'GET', url: '/api/v1/workflows/secrets' })
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.headers['cache-control'], 'no-store')
  assert.equal(listed.json().data.length, 1)
  const grant = await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/grants`, payload: {
    principalType: 'user', principalId: f.recipient.id, permissions: ['manage'],
  } })
  assert.equal(grant.statusCode, 200, grant.body)
  assert.equal(grant.json().data.principalUoaSubject, f.recipient.uoaSub)
  const rotated = await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/rotate`, payload: { value } })
  const revoked = await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/revoke` })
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
  const denied = await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${privateSecret.reference}/rotate`, payload: { value } })
  assert.equal(denied.statusCode, 403, denied.body)
  const foreign = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
    name: 'FOREIGN', value, scopeType: 'team', scopeId: f.sibling.id,
  } })
  assert.equal(foreign.statusCode, 403, foreign.body)
  const agentGrant = await app.inject({ method: 'POST', url: `/api/v1/workflows/secrets/${privateSecret.reference}/grants`, payload: {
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
  const response = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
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
  await assert.rejects(resolveAgentCardSecretPlacements(f.prisma, {
    ...input, sourceActor: undefined,
  }), AgentCardSecretPlacementError)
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
  await assert.rejects(f.prisma.$transaction(tx => storeAgentCardSecrets(tx, { ...storeInput,
    sourceActor: JSON.parse(JSON.stringify(actor)) })), AgentCardSecretPlacementError)
  const outcomes = await f.prisma.$transaction(tx => storeAgentCardSecrets(tx, storeInput))
  const saved = await f.prisma.secret.findFirstOrThrow({ where: { organizationId: f.organization.id, name: 'CARD_KEY' } })
  assert.equal(saved.ownerUoaSubject, f.user.uoaSub)
  assert.equal(saved.scopeId, f.user.id)
  assert.equal(JSON.stringify(outcomes).includes(value), false)
  assert.equal(JSON.stringify(outcomes).includes('infisical://'), false)
})

dbTest('a lock created after card preparation refuses the metadata commit', async t => {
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

for (const change of ['subject', 'team', 'organization', 'custody', 'project', 'lock'] as const) {
  dbTest(`ordinary Save rechecks ${change} changes after external vault I/O`, async t => {
    const f = await vaultAuthorityFixture(t)
    f.state.role = 'admin'
    const actor = await f.actor()
    let removals = 0
    t.mock.method(InfisicalVault.prototype, 'put', async () => {
      await changeDuringVaultWrite(f, change, 'RACE_KEY')
      return 'infisical://fixture/uncommitted-race'
    })
    t.mock.method(InfisicalVault.prototype, 'remove', async () => { removals++ })
    const app = Fastify()
    t.after(() => app.close())
    registerSecretRoutes(app, {
      prisma: f.prisma, requireActorContext: () => actor,
    } as unknown as RouteDeps, f.transport)
    const response = await app.inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
      name: 'RACE_KEY', value, scopeType: change === 'project' ? 'project' : 'personal',
      ...(change === 'project' ? { scopeId: f.secondProject.id } : {}),
    } })
    assert.equal(response.statusCode, change === 'lock' ? 409 : 403, response.body)
    assert.equal(removals, 1)
    assert.equal(await f.prisma.secret.count({ where: {
      organizationId: f.organization.id, vaultReference: 'infisical://fixture/uncommitted-race',
    } }), 0)
  })
}

for (const change of ['subject', 'team', 'organization', 'custody', 'project', 'lock', 'role'] as const) {
  dbTest(`card capture rechecks ${change} changes after external vault I/O`, async t => {
    const f = await vaultAuthorityFixture(t)
    f.state.role = 'admin'
    const actor = await f.actor()
    let removals = 0
    t.mock.method(InfisicalVault.prototype, 'put', async () => {
      await changeDuringVaultWrite(f, change, 'CARD_KEY')
      return 'infisical://fixture/card-race'
    })
    t.mock.method(InfisicalVault.prototype, 'remove', async () => { removals++ })
    await assert.rejects(resolveAgentCardSecretPlacements(f.prisma, { sourceActor: actor,
      vaultAuthorityDeps: f.transport, browserCloud: {} as never, isOrganizationAdmin: true,
      organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id, secrets: { key: value },
      spec: change === 'project' ? spec('project', f.secondProject.id)
        : change === 'role' ? spec('team', f.team.id) : spec('personal'),
    }), (error: unknown) => error instanceof AgentCardSecretPlacementError
      && error.httpStatus === (change === 'lock' ? 409 : 403))
    assert.equal(removals, 1)
    assert.equal(await f.prisma.secret.count({ where: {
      organizationId: f.organization.id, vaultReference: 'infisical://fixture/card-race',
    } }), 0)
  })
}

dbTest('card commit refuses a changed prepared owner subject', async t => {
  const f = await vaultAuthorityFixture(t)
  const actor = await f.actor()
  t.mock.method(InfisicalVault.prototype, 'put', async () => 'infisical://fixture/owner-race')
  const placements = await resolveAgentCardSecretPlacements(f.prisma, { sourceActor: actor,
    vaultAuthorityDeps: f.transport, browserCloud: {} as never, isOrganizationAdmin: false,
    organizationId: f.organization.id, teamId: f.team.id, userId: f.user.id,
    secrets: { key: value }, spec: spec('personal') })
  placements.vault[0]!.ownerUoaSubject = f.recipient.uoaSub
  await assert.rejects(f.prisma.$transaction(tx => storeAgentCardSecrets(tx, {
    sourceActor: actor, organizationId: f.organization.id, userId: f.user.id,
    browserCloud: {} as never, card: { id: randomUUID(), agentId: randomUUID() },
    dashboardCredentials: {} as never, encryptionKeyRing: toEncryptionKeyRing('synthetic-fixture-ring'),
    mcpSecretStore: {} as never, placements, threadId: randomUUID(),
  })), AgentCardSecretPlacementError)
  assert.equal(await f.prisma.secret.count({ where: { organizationId: f.organization.id } }), 0)
})
