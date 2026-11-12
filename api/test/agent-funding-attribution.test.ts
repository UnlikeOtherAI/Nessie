import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { fundingDisplayNames, readAgentModelFunding } from '../src/services/agent-funding-presentation.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
const localDeps: Parameters<typeof fundingDisplayNames>[3] = { personDisplays: {
  invalidateOrganization() {}, resolve: async () => { throw new Error('Unexpected UOA display read') },
} }

test('funding attribution resolves the exact supplier once and maps the current UOA team label', async () => {
  const supplierUserId = randomUUID(), localTeamId = randomUUID(), organizationId = randomUUID()
  const identity = { organizationId: 'upstream-org', teamId: 'upstream-team', subject: 'viewer', tokenVersion: 1 }
  const actor = { actor: { actorType: 'user', actorId: randomUUID() }, tenant: { organizationId },
    actionContext: {uoaIdentity:identity} } as AuthorizedActionContext
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    team: {findFirst: async () => ({externalTeamId:identity.teamId})} }
  const result = await fundingDisplayNames(prisma as never, actor, {supplierUserId,teamId:localTeamId}, {
    personDisplays: {invalidateOrganization() {},resolve: async (_client,input) => {
      assert.deepEqual(input,{organizationId,teamId:localTeamId,userIds:[supplierUserId],identity})
      return [{userId:supplierUserId,subject:'supplier',displayName:'Canonical supplier',
        email:null,avatarUrl:null,lifecycle:'ACTIVE'}]
    }}, readDirectory: async () => ({entries:[{organizationId:identity.organizationId,
      teamId:identity.teamId,label:'Current team'}],pendingInvites:[]}),
  })
  assert.deepEqual(result,{fundingOwnerName:'Canonical supplier',fundingTeamName:'Current team'})
})

 test('the model picker sees only a disabled exact foreign assignment, never its private catalogue', async () => {
  const organizationId = randomUUID(), userId = randomUUID(), subscriptionId = randomUUID()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'active-local-member' }) },
    user: { findUnique: async () => ({ uoaSub: null, displayName: 'Supplier' }) },
    team: { findFirst: async () => ({ name: 'FullSend' }) },
    modelSubscription: { findMany: async ({ where }: { where: { userId: string } }) => {
      assert.equal(where.userId, userId, 'only the caller own catalogue is queried')
      return []
    } },
    modelSubscriptionAgentGrant: { findUnique: async () => ({
      supplierUserId: randomUUID(), subscriptionId, model: 'kimi-for-coding', provider: 'subscription/kimi',
      version: randomUUID(), accountLabel: 'PRIVATE LABEL',
    }) },
  }
  const actor = { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId },
    actionContext: {} } as AuthorizedActionContext
  const result = await readAgentModelFunding(prisma as never, actor, {
    agentId: randomUUID(), systemManaged: false, teamId: randomUUID(),
  }, localDeps)
  assert.equal(result.current?.selectionDisabled, true)
  assert.equal(result.current?.providerDisplayName, 'Kimi for Coding')
  assert.equal(result.current?.modelSubscriptionId, subscriptionId)
  assert.equal(result.current?.fundingOwnerName, 'Supplier')
  assert.equal(result.canRevoke, false)
  assert.deepEqual(result.options, [])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE LABEL/)
})

test("a built-in presents its shared tier beside the reader's obsolete private grant", async () => {
  const organizationId = randomUUID(), userId = randomUUID(), agentId = randomUUID()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'active-local-member' }) },
    user: { findUnique: async () => ({ uoaSub: null, displayName: 'Full Send' }) },
    modelSubscription: { findMany: async () => [] },
    modelSubscriptionAgentGrant: { findUnique: async ({ where }: { where: {
      organizationId_agentId_scopeUserId: { scopeUserId: string }
    } }) => {
      assert.equal(where.organizationId_agentId_scopeUserId.scopeUserId, userId)
      return { supplierUserId: userId, subscriptionId: randomUUID(), model: 'kimi-for-coding',
        provider: 'subscription/kimi', version: randomUUID() }
    } },
    agent: { findUnique: async () => ({ modelTier: 'high' }) },
  }
  const actor = { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId },
    actionContext: {} } as AuthorizedActionContext
  const result = await readAgentModelFunding(prisma as never, actor, {
    agentId, systemManaged: true, teamId: null,
  }, localDeps)
  assert.equal(result.current?.selectionDisabled, true)
  assert.equal(result.canRevoke, true)
  assert.equal(result.sharedTier, 'high')
  assert.equal(result.currentTier, null)
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('a refused UOA name lookup still shows the admitted reader their own Personal Assistant choice', async t => {
  const db = new PrismaClient()
  const organizationId = randomUUID(), userId = randomUUID(), agentId = randomUUID(), bindingId = randomUUID()
  const teamId = randomUUID(), externalOrgId = `funding-${randomUUID()}`, externalTeamId = `team-${randomUUID()}`
  let canonical: Awaited<ReturnType<typeof createCanonicalUoaAuthorityFixture>> | undefined
  t.after(async () => {
    await canonical?.close()
    await db.organization.deleteMany({ where: { id: organizationId } })
    await db.user.deleteMany({ where: { id: userId } })
    await db.$disconnect()
  })
  await db.organization.create({ data: { id: organizationId, externalOrgId } })
  const project = await db.project.create({ data: { organizationId, name: 'Product scope' } })
  await db.team.create({ data: { id: teamId, projectId: project.id, externalOrgId, externalTeamId } })
  await db.user.create({ data: { id: userId, uoaSub: `uoa-${userId}` } })
  canonical = await createCanonicalUoaAuthorityFixture(db,
    { externalOrgId, teams: [{ externalTeamId, name: 'Canonical team' }] },
    [{ id: userId, name: 'Canonical person', role: 'member' }])
  const hostId = randomUUID()
  const prisma = {
    organization: db.organization, team: db.team, user: db.user, organizationMember: db.organizationMember,
    uoaAssuranceCredential: db.uoaAssuranceCredential, $queryRaw: db.$queryRaw.bind(db),
    modelSubscription: { findMany: async () => [] },
    modelSubscriptionAgentGrant: { findUnique: async () => ({ supplierUserId: userId, subscriptionId: null,
      localInferenceBindingId: bindingId, model: 'qwen3.8', provider: 'local/ollama', version: randomUUID() }) },
    agentLocalInferenceBinding: { findFirst: async () => ({ id: bindingId, hostId, manifestDigest: 'a'.repeat(64),
      modelName: 'qwen3.8', inferenceSource: null, capabilitySnapshot: { identitySource: 'owner_configuration' } }) },
    agent: { findUnique: async () => ({ modelTier: 'medium' }) },
  }
  const prepared = await canonical.prepare({ actor: { actorType: 'user', actorId: userId },
    tenant: { organizationId, teamId }, actionContext: { requestId: randomUUID(),
      uoaIdentity: canonical.identityFor(userId, externalTeamId) } } as AuthorizedActionContext)
  assert.equal(prepared.decision.status, 'allowed')
  assert.ok(prepared.actorContext)
  assert.equal(await db.organizationMember.count({ where: { organizationId } }), 0)
  assert.equal(await db.teamMember.count({ where: { teamId } }), 0)
  const refused = async () => { throw new Error('UOA_SESSION_REQUIRED') }
  const result = await readAgentModelFunding(prisma as never, prepared.actorContext, {
    agentId, systemManaged: true, teamId,
  }, { personDisplays: { invalidateOrganization() {}, resolve: refused }, readDirectory: refused })
  assert.equal(result.currentLocalBindingId, bindingId)
  assert.equal(result.current?.localInferenceHostId, hostId)
  assert.equal(result.current?.provider, 'local/ollama')
})

test("a built-in's private tier choice reads back as currentTier, never as a named model", async () => {
  const organizationId = randomUUID(), userId = randomUUID(), agentId = randomUUID()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'active-local-member' }) },
    user: { findUnique: async () => ({ uoaSub: null, displayName: 'Full Send' }) },
    modelSubscription: { findMany: async () => [] },
    modelSubscriptionAgentGrant: { findUnique: async () => ({ supplierUserId: userId, subscriptionId: null,
      localInferenceBindingId: null, modelTier: 'xhigh', model: null, provider: null, version: randomUUID() }) },
    agent: { findUnique: async () => ({ modelTier: 'medium' }) },
  }
  const actor = { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId },
    actionContext: {} } as AuthorizedActionContext
  const result = await readAgentModelFunding(prisma as never, actor, {
    agentId, systemManaged: true, teamId: null,
  }, localDeps)
  assert.equal(result.current, null)
  assert.equal(result.currentTier, 'xhigh')
  assert.equal(result.sharedTier, 'medium')
  assert.equal(result.canRevoke, true)
})
