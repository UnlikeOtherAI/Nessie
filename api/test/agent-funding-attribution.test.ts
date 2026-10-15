import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AuthorizedActionContext, TeamMemberRecord } from '@nessie/schemas'
import { fundingDisplayNames, readAgentModelFunding } from '../src/services/agent-funding-presentation.js'
import { uoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'
import { rememberUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'

test('funding attribution maps local team references to UOA directory ids and reads the supplier identity', async (t) => {
  const userId = randomUUID()
  const localTeamId = randomUUID()
  const externalOrgId = 'uoa-org-funding'
  const externalTeamId = 'uoa-team-funding'
  rememberUoaTeamDirectory(userId, {
    entries: [{ organizationId: externalOrgId, teamId: externalTeamId, label: 'FullSend' }],
    pendingInvites: [],
  }, Date.now(), { subject: 'viewer-subject', organizationId: externalOrgId,
    teamId: externalTeamId, tokenVersion: 1 })
  const list = uoaIdentityDirectory.list
  uoaIdentityDirectory.list = async () => [
    { uoaSub: 'supplier-subject', displayName: 'Connection Supplier' } as TeamMemberRecord,
    { uoaSub: 'viewer-subject', displayName: 'Viewer' } as TeamMemberRecord,
  ]
  t.after(() => { uoaIdentityDirectory.list = list })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId }) },
    user: { findUnique: async () => ({ uoaSub: 'supplier-subject' }) },
    team: { findFirst: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, localTeamId)
      return { externalTeamId }
    } },
  }
  const actor = { actor: { actorType: 'user', actorId: userId },
    tenant: { organizationId: randomUUID() }, actionContext: {
      uoaIdentity: { subject: 'viewer-subject', organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 },
    } } as AuthorizedActionContext
  assert.deepEqual(await fundingDisplayNames(prisma as never, actor, {
    supplierUserId: randomUUID(), teamId: localTeamId,
  }), { fundingTeamName: 'FullSend', fundingOwnerName: 'Connection Supplier' })
})

 test('the model picker sees only a disabled exact foreign assignment, never its private catalogue', async () => {
  const organizationId = randomUUID(), userId = randomUUID(), subscriptionId = randomUUID()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
    user: { findUnique: async () => ({ displayName: 'Supplier' }) },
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
    modelConfig: { provider: 'deepseek', serviceId: 'openrouter', modelName: 'meta/muse-spark-1.3-contributor' },
  })
  assert.equal(result.current?.selectionDisabled, true)
  assert.equal(result.current?.providerDisplayName, 'Kimi for Coding')
  assert.equal(result.current?.modelSubscriptionId, subscriptionId)
  assert.equal(result.current?.fundingOwnerName, 'Supplier')
  assert.equal(result.canRevoke, false)
  assert.deepEqual(result.options, [])
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE LABEL/)
})

test('a built-in with null stored model presents the real shared route beside its obsolete private grant', async () => {
  const organizationId = randomUUID(), userId = randomUUID(), agentId = randomUUID()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
    user: { findUnique: async () => ({ displayName: 'Full Send' }) },
    modelSubscription: { findMany: async () => [] },
    modelSubscriptionAgentGrant: { findUnique: async ({ where }: { where: {
      organizationId_agentId_scopeUserId: { scopeUserId: string }
    } }) => {
      assert.equal(where.organizationId_agentId_scopeUserId.scopeUserId, userId)
      return { supplierUserId: userId, subscriptionId: randomUUID(), model: 'kimi-for-coding',
        provider: 'subscription/kimi', version: randomUUID() }
    } },
    agent: { findUnique: async () => ({ model: null, provider: null }) },
  }
  const actor = { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId },
    actionContext: {} } as AuthorizedActionContext
  const result = await readAgentModelFunding(prisma as never, actor, {
    agentId, systemManaged: true, teamId: null,
    modelConfig: { provider: 'deepseek', serviceId: 'openrouter', modelName: 'meta/muse-spark-1.3-contributor' },
  })
  assert.equal(result.current?.selectionDisabled, true)
  assert.equal(result.canRevoke, true)
  assert.deepEqual(result.sharedDefault, { model: 'meta/muse-spark-1.3-contributor', provider: 'openrouter',
    displayName: 'meta/muse-spark-1.3-contributor', providerDisplayName: 'openrouter', source: 'ledger' })
})
