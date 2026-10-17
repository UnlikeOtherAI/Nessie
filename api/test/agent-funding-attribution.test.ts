import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { fundingDisplayNames, readAgentModelFunding } from '../src/services/agent-funding-presentation.js'
import { rememberUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'

test('funding attribution maps local team references and hydrates only current team people', async () => {
  const userId = randomUUID()
  const localTeamId = randomUUID()
  const externalOrgId = 'uoa-org-funding'
  const externalTeamId = 'uoa-team-funding'
  const supplierUserId = randomUUID()
  rememberUoaTeamDirectory(userId, {
    entries: [{ organizationId: externalOrgId, teamId: externalTeamId, label: 'FullSend' }],
    pendingInvites: [],
  })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId }) },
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
    supplierUserId, teamId: localTeamId,
  }, async (_client, scope) => {
    assert.equal(scope.organizationId, actor.tenant.organizationId)
    assert.equal(scope.teamId, localTeamId)
    assert.equal(scope.userId, userId)
    assert.deepEqual(scope.uoaIdentity, actor.actionContext.uoaIdentity)
    return [{ userId: supplierUserId, displayName: 'Connection Supplier', email: null,
      avatarImageUrl: null, orgRole: null, teamRole: null }]
  }), { fundingTeamName: 'FullSend', fundingOwnerName: 'Connection Supplier' })
})

test('the bound model funding reader passes its admitted identity to the subscription catalogue', async () => {
  const userId = randomUUID(), organizationId = randomUUID(), localTeamId = randomUUID()
  const externalOrgId = 'uoa-org-funding-reader', externalTeamId = 'uoa-team-funding-reader'
  const identity = { subject: 'funding-reader', organizationId: externalOrgId,
    teamId: externalTeamId, tokenVersion: 3 }
  rememberUoaTeamDirectory(userId, { entries: [{ organizationId: externalOrgId,
    teamId: externalTeamId, label: 'Current team' }], pendingInvites: [] })
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId }) },
    team: { findFirst: async () => ({ externalTeamId }) },
    modelSubscriptionAgentGrant: { findUnique: async () => null },
  }
  const actor = { actor: { actorType: 'user', actorId: userId }, tenant: { organizationId },
    actionContext: { uoaIdentity: identity } } as AuthorizedActionContext
  let rosterInput: { teamId: string; uoaIdentity?: typeof identity } | undefined
  const result = await readAgentModelFunding(prisma as never, actor, {
    agentId: randomUUID(), systemManaged: false, teamId: localTeamId,
    modelConfig: { provider: 'deepseek', serviceId: 'openrouter', modelName: 'meta/muse-spark-1.3-contributor' },
  }, {
    readSubscriptionOptions: async (_client, input) => {
      assert.deepEqual(input.uoaIdentity, identity)
      return []
    },
    readPeople: async (_client, input) => {
      rosterInput = { teamId: input.teamId, uoaIdentity: input.uoaIdentity }
      return []
    },
  })
  assert.deepEqual(rosterInput, { teamId: localTeamId, uoaIdentity: identity })
  assert.deepEqual(result.options, [])
  assert.deepEqual(result.current, null)
})

 test('the model picker sees only a disabled exact foreign assignment, never its private catalogue', async () => {
  const organizationId = randomUUID(), userId = randomUUID(), subscriptionId = randomUUID()
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: null }),
      findFirst: async () => ({ role: 'member', deactivatedAt: null }),
    },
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
    organizationMember: {
      findUnique: async () => ({ deactivatedAt: null }),
      findFirst: async () => ({ role: 'member', deactivatedAt: null }),
    },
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
