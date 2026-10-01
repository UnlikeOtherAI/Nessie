import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { TeamScopeError } from '@nessie/db'
import { requestHash, type MemoryBinding } from '@remember-ninja/learning'
import { authorizeRememberSources } from '../src/remember-source-authority.js'

test('a copied grant, owner role and readable private destination cannot admit a callback', async () => {
  const userId = randomUUID(), organizationId = randomUUID(), teamId = randomUUID(), agentId = randomUUID()
  const binding: MemoryBinding = { subject: 'alice', organizationId: 'org', teamId: 'team-a', tokenVersion: 1,
    localOrganizationId: organizationId, localTeamId: teamId, agentId, requestId: randomUUID(), runId: null,
    destinationId: randomUUID(), operation: 'memory.read', bodyHash: requestHash({ endpoint: 'health', body: {} }),
    grantId: randomUUID() }
  let reads = 0, loaded = false, checked = false
  const prisma = { learningSourceGrant: { findUnique: async () => {
    reads++
    return { id: binding.grantId, binding, actorContext: {
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] }, tenant: { organizationId, teamId },
    }, request: { endpoint: 'health', cohort: null }, expiresAt: new Date(Date.now() + 30_000) }
  } }, thread: { findFirst: async () => {
    reads++
    return { channel: { visibility: 'private', teamId, members: [{ userId }] } }
  } } } as unknown as PrismaClient
  const request = { binding, cohort: null, processorId: null, sources: [], revisionSources: [] }
  await assert.rejects(authorizeRememberSources({ prisma,
    liveAuthority: async () => { checked = true },
    externalSourceLoader: async () => { loaded = true; return null },
  }, { ...request, requestHash: requestHash(request) }), TeamScopeError)
  assert.equal(reads, 0)
  assert.equal(loaded, false)
  assert.equal(checked, false)
})
