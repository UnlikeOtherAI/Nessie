import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { Pool } from 'pg'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { mintPrivateAssignmentProof } from '../../packages/executor-manage/test/private-assignment-fixture.js'
import { issueRefreshToken } from '../src/services/refresh-token.js'
import { createSessionIssuers } from '../src/services/session-issuers.js'
import { recoverExecutorOwnerGrants } from '../src/services/executor-owner-recovery.js'
import { executorCustodyHttpFixture } from './support/executor-custody-http-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

async function setup(t: TestContext) {
  const f = await executorCustodyHttpFixture()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const deps = f.deps
  Object.assign(deps.config.api, { publicUrl: 'https://api.nessie.test' })
  Object.assign(deps.realtimeHub, { pool })
  t.after(async () => {
    await pool.end()
    await f.cleanup()
  })
  const original = await f.raw.executorPrivateSessionOwner.findUniqueOrThrow({ where: { executorId: f.executorId } })
  const session = async (userId = f.ownerId, version = 2) => {
    f.setEpoch(userId, version)
    const person = await mintPrivateAssignmentProof(f, userId, { sameFamily: false, tokenVersion: version })
    const identity = person.actionContext.uoaIdentity!
    const proof = await f.raw.uoaAssuranceCredential.findUniqueOrThrow({
      where: { id: identity.assuranceCredentialId },
    })
    const issuer = createSessionIssuers({ prisma: f.prisma, authSecret: randomUUID(), defaultProviderType: 'uoa',
      tokenTtlSeconds: 600, authorizeUoaRequest: async () => ({ status: 'allowed', role: 'member',
        externalTeamIds: [f.externalTeamId], teamRoles: { [f.externalTeamId]: 'member' } }) })
    const context = { userId, organizationId: f.organizationId, providerId: 'uoa', providerType: 'uoa' as const }
    const issued = await issuer.buildSessionForUser({ ...context, projectId: f.projectId, teamId: f.teamId,
      uoaIdentity: identity, roles: ['member'] })
    await issueRefreshToken(f.prisma, { ...context, sessionId: issued.sessionId, ttlSeconds: 600,
      encryption: f.encryption, familyId: proof.familyId!, uoaSession: {
        configUrl: 'https://nessie.test/config', identity, refreshToken: randomUUID(),
        refreshTokenExpiresAt: proof.expiresAt, assurance: { id: proof.id, assuranceId: proof.assuranceId,
          reference: 'synthetic', clientDomain: proof.clientDomain!, expiresAt: proof.expiresAt },
      } })
    f.as(person)
    return issued.claims
  }
  const stored = async (id = f.executorId) => UoaSessionIdentitySchema.parse(
    (await f.raw.executor.findUniqueOrThrow({ where: { id } })).pairingUoaIdentity)
  const prune = () => f.raw.uoaAssuranceCredential.delete({ where: { id: original.originalAssuranceCredentialId } })
  return { ...f, deps, session, stored, original, prune }
}

dbTest('one owner session restores pruned pairings, preserves history and needs no Confirm', async t => {
  const f = await setup(t)
  const old = await f.stored()
  const legacy = await f.raw.executor.create({ data: { organizationId: f.organizationId, scopeKind: 'private',
    pairingOwnerUserId: f.ownerId, pairingTeamId: f.teamId, pairingUoaIdentity: old, label: 'Earlier pairing',
    lastSeenAt: new Date(), status: 'offline', activeConnectionEpoch: 1n, machinePublicKey: f.machinePublicKey } })
  await f.raw.executorHostSession.create({ data: { executorId: legacy.id, sessionId: randomUUID(),
    ownerKey: f.ownerKey, title: 'Earlier session', root: 'work', agent: 'codex', status: 'idle',
    reportedAt: new Date(), requestedUntil: new Date(0) } })
  await f.prune()
  const claims = await f.session()
  const detail = () => f.app.inject({ method: 'GET', url: '/api/v1/executors/' + f.executorId })
  assert.equal((await detail()).json().data.ownerConfirmationNeeded, true)
  const recover = () => recoverExecutorOwnerGrants(f.deps, claims)
  await Promise.all([recover(), recover()])
  await recover()
  const view = await detail()
  assert.equal(view.statusCode, 200, view.body)
  assert.ok(!view.json().data.ownerConfirmationNeeded)
  assert.deepEqual(f.events, [{ scopes: [{ kind: 'user', organizationId: f.organizationId,
    userId: f.ownerId, teamId: f.teamId }], event: { event: 'executor.inventory.changed', data: {} } }])
  assert.equal(f.grantCalls.filter(call => call.path === '/auth/agent-grants').length, 2)
  for (const id of [legacy.id, f.executorId]) {
    const identity = await f.stored(id)
    assert.equal(identity.tokenVersion, 2)
    assert.equal(identity.subject, old.subject)
    assert.equal((await f.raw.uoaAssuranceCredential.findUniqueOrThrow({
      where: { id: identity.assuranceCredentialId },
    })).kind, 'agent_grant')
    assert.equal(await f.raw.auditLog.count({ where: { resourceId: id, action: 'executor.owner_grant_restored' } }), 1)
    assert.ok(f.grantCalls.some(call => call.body.connection_id === id))
  }
  assert.deepEqual(await f.raw.executorPrivateSessionOwner.findUnique({ where: { executorId: f.executorId } }),
    f.original)
  assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: { executorId: legacy.id } }), 0)
  assert.equal(await f.raw.executorHostSession.count({ where: { executorId: legacy.id } }), 1)
})

dbTest('a failed grant upgrades on the next owner rotation, never after grant revocation or pruning', async t => {
  const f = await setup(t)
  const claims = await f.session(f.ownerId, 1)
  const old = await f.stored()
  const denied = { ...f.deps, executorAuthorityTransport: { ...f.transport,
    fetchImpl: async () => new Response('{}', { status: 403 }) } }
  await recoverExecutorOwnerGrants(denied, claims)
  assert.deepEqual(await f.stored(), old)
  assert.equal(f.events.length, 0)
  await recoverExecutorOwnerGrants(f.deps, claims)
  const grant = await f.stored()
  assert.notEqual(grant.assuranceCredentialId, old.assuranceCredentialId)
  await f.raw.uoaAssuranceCredential.update({ where: { id: grant.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await recoverExecutorOwnerGrants(f.deps, claims)
  await f.raw.uoaAssuranceCredential.delete({ where: { id: grant.assuranceCredentialId } })
  await recoverExecutorOwnerGrants(f.deps, claims)
  assert.deepEqual(await f.stored(), grant)
  assert.equal(f.grantCalls.length, 1)
})

dbTest('guest, admin, other team, lost membership and an invalidated pairing never recover', async t => {
  const f = await setup(t)
  await f.prune()
  await recoverExecutorOwnerGrants(f.deps, await f.session(f.adminId))
  const claims = await f.session()
  const authority = f.deps.humanAuthority
  await recoverExecutorOwnerGrants({ ...f.deps, humanAuthority: {
    ...authority, async prepare(scope, options) {
      const prepared = await authority.prepare(scope, options)
      const { decision } = prepared
      assert.ok(decision.status === 'allowed' && decision.entitlements.kind === 'uoa')
      return { ...prepared, decision: { ...decision, entitlements: { ...decision.entitlements,
        teamRoles: { [f.externalTeamId]: 'guest' } } } }
    },
  } }, claims)
  assert.equal(f.grantCalls.length, 0, 'a fresh guest role prevents issuing a grant')
  await recoverExecutorOwnerGrants(f.deps, { ...claims, team: randomUUID() })
  f.allowed.delete(f.ownerId)
  await recoverExecutorOwnerGrants(f.deps, claims)
  f.allowed.add(f.ownerId)
  await f.raw.executorPrivateSessionOwner.update({ where: { executorId: f.executorId },
    data: { invalidatedAt: new Date() } })
  await recoverExecutorOwnerGrants(f.deps, claims)
  assert.equal(f.grantCalls.length, 0)
  assert.equal(f.events.length, 0)
  assert.equal((await f.stored()).assuranceCredentialId, f.original.originalAssuranceCredentialId)
})

for (const race of ['session', 'computer'] as const) {
  dbTest('a concurrent ' + race + ' revocation rejects and retires the unused grant', async t => {
    const f = await setup(t)
    await f.prune()
    const claims = await f.session()
    const transport = f.deps.executorAuthorityTransport!
    await recoverExecutorOwnerGrants({ ...f.deps, executorAuthorityTransport: {
      ...transport, fetchImpl: async (url, init) => {
        const response = await transport.fetchImpl!(url, init)
        if (new URL(String(url)).pathname === '/auth/agent-grants') {
          if (race === 'session') await f.raw.authSession.update({ where: { id: claims.sid },
            data: { revokedAt: new Date() } })
          else await f.raw.executor.update({ where: { id: f.executorId }, data: { status: 'revoked' } })
        }
        return response
      } } }, claims)
    assert.equal((await f.stored()).assuranceCredentialId, f.original.originalAssuranceCredentialId)
    assert.equal(f.grants.size, 1)
    assert.equal(f.events.length, 0)
    assert.ok([...f.grants.values()].every(g => g.revoked))
    assert.equal(await f.raw.uoaAssuranceCredential.count({
      where: { subject: claims.uoaIdentity!.subject, kind: 'agent_grant', revokedAt: null },
    }), 0)
  })
}
