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
