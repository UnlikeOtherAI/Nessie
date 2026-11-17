import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { getAgentStorePublication } from '../src/agent-store/publish/publication.js'
import type { AgentStoreDeps } from '../src/agent-store/authority.js'

test('publication resolves original authority once and passes it to the entitled reader', async () => {
  const organizationId = '74000000-0000-4000-8000-000000000011'
  const userId = '74000000-0000-4000-8000-000000000012'
  const teamId = '74000000-0000-4000-8000-000000000013'
  const agentId = '74000000-0000-4000-8000-000000000014'
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId, teamId }, actionContext: { requestId: 'publication-count' },
  })
  let organizationReads = 0
  const prisma = {
    organization: { findUnique: async () => { organizationReads++; return { externalOrgId: null } } },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findFirst: async () => ({ id: 'membership' }) },
    agent: { findFirst: async () => ({ id: agentId, systemManaged: true, agentKind: 'shared',
      organizationId, teamId, ownerUserId: null, visibility: 'team', executionMode: 'managed', toolPolicy: {} }) },
    agentListing: { findUnique: async () => null },
    agentListingInstall: { findUnique: async () => null },
  } as unknown as PrismaClient
  const result = await getAgentStorePublication(prisma, {} as AgentStoreDeps, actor, agentId)
  assert.equal(result.publishable, false)
  assert.equal(organizationReads, 1, 'preparation must reuse the already-resolved original reader')
})

test('publishable agents pass that same proof through the document-home reader too', async () => {
  const id = '74000000-0000-4000-8000-000000000041'
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'publication-documents-proof' } })
  let organizationReads = 0
  let documentReads = 0
  // This is an ordinary owned agent, with no listing or store origin, and an active local principal.
  const prisma = { organization: { findUnique: async () => { organizationReads++; return { externalOrgId: null } } },
    user: { findUnique: async () => ({ uoaSub: null }) },
    organizationMember: { findFirst: async () => ({ id }), findUnique: async () => ({ role: 'owner', deactivatedAt: null }) },
    agent: { findFirst: async () => ({ id, organizationId: id, teamId: id, ownerUserId: id,
      visibility: 'team', systemManaged: false, executionMode: 'inference', parentAgentId: null,
      provider: 'openai', localInferenceBindingId: null, toolPolicy: {}, role: 'assistant', name: 'Source' }) },
    agentListing: { findUnique: async () => null }, agentListingInstall: { findUnique: async () => null },
  } as unknown as PrismaClient
  const deps = { canReadAgentDocumentsHome: async (_actor, _agentId, verified) => {
    documentReads++
    assert.deepEqual(verified, { kind: 'local', organizationId: id, userId: id })
    return true
  } } as AgentStoreDeps
  assert.equal((await getAgentStorePublication(prisma, deps, actor, id)).publishable, true)
  assert.equal(organizationReads, 1)
  assert.equal(documentReads, 1)
})
