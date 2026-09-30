import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { requestHash, type MemoryBinding } from '@remember-ninja/learning'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { authorizeRememberSources } from '../src/remember-source-authority.js'

test('a private destination in a sibling team is refused even for its owner and organisation administrator', async () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const userId = randomUUID()
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), teamId,
      uoaIdentity: { subject: 'same-subject', organizationId: 'external-org', teamId: 'external-team', tokenVersion: 1 } } }
  const binding: MemoryBinding = { subject: 'same-subject', organizationId: 'external-org', teamId: 'external-team',
    tokenVersion: 1, localOrganizationId: organizationId, localTeamId: teamId, agentId: randomUUID(),
    requestId: actor.actionContext.requestId, runId: null, destinationId: randomUUID(), operation: 'memory.read',
    bodyHash: requestHash({ endpoint: 'health', body: {} }), grantId: randomUUID() }
  let destinationTeam = randomUUID()
  let loaded = false
  const prisma = { learningSourceGrant: {
    findUnique: async () => ({ id: binding.grantId, binding, actorContext: actor,
      request: { endpoint: 'health', cohort: null }, checksRemaining: 10, expiresAt: new Date(Date.now() + 30_000) }),
    updateMany: async () => ({ count: 1 }),
  }, thread: { findFirst: async () => ({ startedByUserId: userId,
    channel: { visibility: 'private', teamId: destinationTeam, members: [{ userId }] } }) } } as unknown as PrismaClient
  const request = { binding, cohort: null, processorId: null, sources: [], revisionSources: [] }
  const input = { ...request, requestHash: requestHash(request) }
  const dependencies = { prisma, liveAuthority: async () => {},
    externalSourceLoader: async () => { loaded = true; return null } }
  await assert.rejects(authorizeRememberSources(dependencies, input), /destination_team_mismatch/)
  assert.equal(loaded, false)
  destinationTeam = teamId
  assert.deepEqual((await authorizeRememberSources(dependencies, input)).allowedSources, [])
})

test('personal cohorts require the exact team even with no evidence, and derived private subjects survive recall', async () => {
  const organizationId = randomUUID(), teamId = randomUUID(), userId = randomUUID(), agentId = randomUUID()
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(), teamId,
      uoaIdentity: { subject: 'alice', organizationId: 'org', teamId: 'team-a', tokenVersion: 1 } } }
  const binding: MemoryBinding = { subject: 'alice', organizationId: 'org', teamId: 'team-a', tokenVersion: 1,
    localOrganizationId: organizationId, localTeamId: teamId, agentId,
    requestId: actor.actionContext.requestId, runId: null, destinationId: `knowledge:${agentId}`,
    operation: 'memory.read', bodyHash: requestHash({ endpoint: 'health', body: {} }), grantId: randomUUID() }
  const sibling = { scope: 'personal' as const, organizationId: 'org', teamId: 'team-b', subject: 'alice', agentId }
  let cohort: typeof sibling | null = sibling
  const source = { kind: 'artifact' as const, id: 'readable-derived', revision: 'v1', rootId: 'readable-derived', epoch: 0 }
  let sourceAuthorUserId: string | null = 'someone-else'
  let consumed = false
  let originalLive = true
  let revokeWhileLoading = false
  const prisma = { learningSourceGrant: {
    findUnique: async () => ({ id: binding.grantId, binding, actorContext: actor,
      request: { endpoint: 'health', cohort }, checksRemaining: 10, expiresAt: new Date(Date.now() + 30_000) }),
    updateMany: async () => { consumed = true; return { count: 1 } },
  } } as unknown as PrismaClient
  const dependencies = { prisma, liveAuthority: async () => {
    if (!originalLive) throw new Error('original_source_revoked')
  }, externalSourceLoader: async () => {
    if (revokeWhileLoading) originalLive = false
    return { source, content: 'summary readable under existing app access', basis: [], channelId: 'public-room', teamId,
      publicChannel: true, humanAuthorId: null,
      disclosureSources: [{ sourceChannelId: 'original-private-room', sourceAuthorUserId }] }
  } }
  const call = (revisionSources: { revisionId: string; cohort: typeof sibling; sources: typeof source[] }[] = []) => {
    const request = { binding, cohort, processorId: null, sources: [], revisionSources }
    return authorizeRememberSources(dependencies, { ...request, requestHash: requestHash(request) })
  }
  await assert.rejects(call(), /cohort_authority_mismatch/)
  assert.equal(consumed, false)
  cohort = null
  assert.deepEqual((await call([{ revisionId: 'sibling', cohort: sibling, sources: [source] }])).allowedRevisionIds, [])
  const own = { ...sibling, teamId: 'team-a' }
  for (const privateSubject of ['someone-else', null]) {
    sourceAuthorUserId = privateSubject
    assert.deepEqual((await call([{ revisionId: 'private', cohort: own, sources: [source] }])).allowedRevisionIds, [])
  }
  sourceAuthorUserId = userId
  assert.deepEqual((await call([{ revisionId: 'own', cohort: own, sources: [source] }])).allowedRevisionIds, ['own'])
  revokeWhileLoading = true
  await assert.rejects(call([{ revisionId: 'own', cohort: own, sources: [source] }]), /original_source_revoked/)
})
