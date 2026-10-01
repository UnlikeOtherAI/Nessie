import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  installOriginalAuthorityEnvironment, runWithOriginalWorkerClaim,
} from '../src/run/original-authority.test-support.js'
import {
  createInMemorySubscriptionSecretStore,
  requireSubscriptionAdapter,
  subscriptionSecretName,
} from '@nessie/model-subscriptions'
import { ProviderHttpError } from '@nessie/runtime'
import { noteSubscriptionFailure } from '../src/run/execute/subscription-health.js'
import { resolveStageProviderConfig as resolveStageProviderConfigUnderTest } from '../src/run/inference-provider.js'
import { applyBudgetGate } from '../src/run/execute/budget-gate.js'
import {
  resolveRunSubscriptionBinding as resolveRunSubscriptionBindingUnderTest,
  subscriptionUnavailableNotice,
} from '../src/run/execute/subscription-binding.js'
import type { ExecutionDependencies, RunContext } from '../src/run/execute/types.js'

/**
 * The lane decision: which purse a run spends, and what the organization budget
 * is allowed to do about it.
 *
 * Spec: docs/plans/2026-09-02-personal-model-subscriptions.md §2.4.
 */

const ORGANIZATION_ID = '00000000-0000-4000-8000-000000000031'
const TEAM_ID = '00000000-0000-4000-8000-000000000032'
const AGENT_ID = '00000000-0000-4000-8000-000000000033'
const USER_ID = '00000000-0000-4000-8000-000000000034'
const SUBSCRIPTION_ID = '11111111-1111-4111-8111-111111111111'
const CREDENTIAL_ID = '22222222-2222-4222-8222-222222222222'
const CREDENTIAL_NAME = subscriptionSecretName(SUBSCRIPTION_ID, CREDENTIAL_ID)

const credentialPointer = () => ({
  id: CREDENTIAL_ID,
  subscriptionId: SUBSCRIPTION_ID,
  vaultSecretName: CREDENTIAL_NAME,
})

installOriginalAuthorityEnvironment()

const withSubscriptionClaim = <T>(context: RunContext, body: () => Promise<T>) =>
  runWithOriginalWorkerClaim({
    actorContext: {
      actor: { actorId: USER_ID, actorType: 'user' },
      tenant: { organizationId: context.channel.organizationId, teamId: TEAM_ID },
    },
    channel: { organizationId: context.channel.organizationId, teamId: TEAM_ID },
  }, body)

const resolveRunSubscriptionBinding = (deps: ExecutionDependencies, context: RunContext) =>
  withSubscriptionClaim(context, () => resolveRunSubscriptionBindingUnderTest(deps, context))

const resolveStageProviderConfig = (
  prisma: Parameters<typeof resolveStageProviderConfigUnderTest>[0],
  input: Parameters<typeof resolveStageProviderConfigUnderTest>[1],
) => runWithOriginalWorkerClaim({
  actorContext: {
    actor: { actorId: USER_ID, actorType: 'user' },
    tenant: { organizationId: input.organizationId, teamId: TEAM_ID },
  },
  channel: { organizationId: input.organizationId, teamId: TEAM_ID },
}, () => resolveStageProviderConfigUnderTest(prisma, input))

const noteSubscriptionFailureWithClaim = (
  deps: ExecutionDependencies,
  context: RunContext,
  input: Parameters<typeof noteSubscriptionFailure>[2],
) => withSubscriptionClaim(context, () => noteSubscriptionFailure(deps, context, input))

const baseContext = (agent: Partial<RunContext['agent']>): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'medium',
    executionMode: 'inference',
    id: AGENT_ID,
    model: 'glm-4.6',
    name: 'Test',
    ownerUserId: USER_ID,
    parentAgentId: null,
    provider: null,
    runLimits: null,
    systemPrompt: null,
    ...agent,
  },
  channel: { id: 'chan-1', organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
  run: { id: 'run-1', threadId: 'thread-1' },
} as unknown as RunContext)

const depsWith = (overrides: Record<string, unknown> = {}): ExecutionDependencies => ({
  prisma: {
    agent: { findFirst: async () => ({ systemManaged: false, teamId: null, visibility: 'team',
      ownerUserId: USER_ID, modelFundingVersion: 'funding-1',
      modelSubscriptionId: '11111111-1111-4111-8111-111111111111', provider: `subscription/${(overrides.subscription as { provider?: string })?.provider ?? 'glm'}`,
      model: overrides.model ?? 'glm-4.6' }) },
    modelSubscriptionAgentGrant: {
      findFirst: async ({ where }: { where: { organizationId: string; agentId: string; scopeUserId: string } }) => {
        if (where.organizationId !== ORGANIZATION_ID || where.agentId !== AGENT_ID || where.scopeUserId !== '') return null
        return overrides.subscription ? {
          organizationId: where.organizationId,
          agentId: where.agentId,
          scopeUserId: where.scopeUserId,
          supplierUserId: USER_ID,
          subscriptionId: '11111111-1111-4111-8111-111111111111',
          version: 'funding-1', model: overrides.model ?? 'glm-4.6',
          provider: `subscription/${(overrides.subscription as { provider?: string })?.provider ?? 'glm'}`,
        } : null
      },
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    modelSubscription: {
      findFirst: async () => overrides.subscription
        ? { teamId: TEAM_ID, ...(overrides.subscription as Record<string, unknown>) }
        : null,
      findUnique: async () => overrides.subscription ?? null,
    },
    organizationMember: {
      findFirst: async () => (overrides.membership as { deactivatedAt?: unknown })?.deactivatedAt ? null : { id: 'member-1' },
      findUnique: async () => overrides.membership ?? { deactivatedAt: null },
    },
  },
} as unknown as ExecutionDependencies)

test('an ordinary agent resolves to the Ledger lane', async () => {
  const resolution = await resolveRunSubscriptionBinding(
    depsWith(),
    baseContext({ provider: 'openai' }),
  )
  assert.equal(resolution.kind, 'ledger')
})

test('a dangling subscription pointer fails closed rather than falling back to Ledger', async () => {
  // Disconnecting sets the agent's pointer to NULL (SetNull). Falling back here
  // would quietly move the person's spend onto the organization.
  const resolution = await resolveRunSubscriptionBinding(
    depsWith(),
    baseContext({ modelSubscriptionId: null, provider: 'subscription/glm' }),
  )
  assert.equal(resolution.kind, 'unavailable')
})

test('an adapter this process does not know fails closed', async () => {
  // The rolling-deploy case: an API replica wrote a selection a newer release
  // understands and this worker does not.
  const resolution = await resolveRunSubscriptionBinding(
    depsWith(),
    baseContext({
      modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
      provider: 'subscription/some-future-provider',
    }),
  )
  assert.equal(resolution.kind, 'unavailable')
})

test('an agent with no owner cannot spend a personal plan', async () => {
  const resolution = await resolveRunSubscriptionBinding(
    depsWith(),
    baseContext({
      modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
      ownerUserId: null,
      provider: 'subscription/glm',
    }),
  )
  assert.equal(resolution.kind, 'unavailable')
})

test('a healthy link pins the subscription and its credential generation', async (t) => {
  const deps = depsWith({ subscription: {
    credentialEpoch: 7, id: '11111111-1111-4111-8111-111111111111',
    organizationId: ORGANIZATION_ID, provider: 'glm', status: 'active', userId: USER_ID,
  } })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: CREDENTIAL_NAME, bundle: { accessToken: 'test-only-key' } })
  deps.subscriptionSecrets = secrets
  Object.assign(deps.prisma, {
    modelSubscriptionCredential: { findUnique: async () => credentialPointer() },
    modelSubscriptionModelRestriction: { findMany: async () => [] },
  })
  const adapter = requireSubscriptionAdapter('glm')
  const original = adapter.discoverModels
  adapter.discoverModels = async () => [{ model: 'glm-4.6', displayName: 'glm-4.6', availability: 'listed' }]
  t.after(() => { adapter.discoverModels = original })
  const context = baseContext({
    modelSubscriptionId: '11111111-1111-4111-8111-111111111111', provider: 'subscription/glm',
  })
  const resolution = await resolveRunSubscriptionBinding(deps, context)
  assert.equal(resolution.kind, 'subscription')
  if (resolution.kind !== 'subscription') return
  assert.equal(resolution.binding.epoch, 7)
  assert.equal(resolution.binding.ownerUserId, USER_ID)
  // A successful cached listing cannot authorize a run after credential storage disappears.
  deps.subscriptionSecrets = null
  assert.equal((await resolveRunSubscriptionBinding(deps, context)).kind, 'unavailable')
})

test('only a confirmed missing model carries replacement choices', async (t) => {
  const adapter = requireSubscriptionAdapter('glm')
  const original = adapter.discoverModels
  t.after(() => { adapter.discoverModels = original })
  const createDeps = async () => {
    const deps = depsWith({ model: 'retired', subscription: {
      credentialEpoch: 7, id: '11111111-1111-4111-8111-111111111111',
      organizationId: ORGANIZATION_ID, provider: 'glm', status: 'active', userId: USER_ID,
    } })
    const secrets = createInMemorySubscriptionSecretStore()
    await secrets.write({ name: CREDENTIAL_NAME, bundle: { accessToken: 'test-only-key' } })
    deps.subscriptionSecrets = secrets
    Object.assign(deps.prisma, {
      modelSubscriptionCredential: { findUnique: async () => credentialPointer() },
      modelSubscriptionModelRestriction: { findMany: async () => [] },
    })
    return deps
  }
  const context = baseContext({
    modelSubscriptionId: '11111111-1111-4111-8111-111111111111', provider: 'subscription/glm', model: 'retired',
  })
  adapter.discoverModels = async () => [{ model: 'new-model-id', displayName: 'new-model-id', availability: 'listed' }]
  const missing = await resolveRunSubscriptionBinding(await createDeps(), context)
  assert.equal(missing.kind, 'unavailable')
  if (missing.kind !== 'unavailable') return
  assert.equal(missing.replacement?.models[0]?.model, 'new-model-id')
  assert.equal(missing.replacement?.binding.epoch, 7)
  adapter.discoverModels = async () => { throw new Error('temporary outage') }
  const failed = await resolveRunSubscriptionBinding(await createDeps(), context)
  assert.equal(failed.kind, 'unavailable')
  if (failed.kind !== 'unavailable') return
  assert.equal(failed.replacement, undefined)
})

test('the organization budget does not gate a run the organization is not paying for', async () => {
  // evaluateBudget would throw on this fake prisma if it were reached at all,
  // which is exactly the assertion: a pinned run never consults it.
  const deps = {
    prisma: {
      $queryRaw: () => {
        throw new Error('budget evaluation must not run for a subscription lane')
      },
    },
  } as unknown as ExecutionDependencies
  const verdict = await applyBudgetGate(
    deps,
    baseContext({ provider: 'subscription/glm' }),
    { actorContext: { tenant: { organizationId: ORGANIZATION_ID } } } as never,
    { subscriptionPinned: true },
  )
  assert.deepEqual(verdict, { blocked: false, modelOverride: null })
})


test('Kimi admission pins confirmed capacity, conservatively bounds unknown capacity and never grows a resumed pin', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const subscription = { id, credentialEpoch: 7, organizationId: ORGANIZATION_ID, provider: 'kimi',
    status: 'active', userId: USER_ID }
  const deps = depsWith({ subscription, model: 'k3' })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: CREDENTIAL_NAME, bundle: { accessToken: 'test-only-key' } })
  deps.subscriptionSecrets = secrets
  Object.assign(deps.prisma, {
    modelSubscriptionCredential: { findUnique: async () => credentialPointer() },
    modelSubscriptionModelRestriction: { findMany: async () => [] },
  })
  const adapter = requireSubscriptionAdapter('kimi')
  const original = adapter.discoverModels
  let capacity: number | undefined = 1048576
  adapter.discoverModels = async () => [{ model: 'k3', displayName: 'K3', contextWindowTokens: capacity }]
  const context = baseContext({ model: 'k3', modelSubscriptionId: id, provider: 'subscription/kimi' })
  try {
    const admitted = await resolveRunSubscriptionBinding(deps, context)
    assert.equal(admitted.kind, 'subscription')
    if (admitted.kind !== 'subscription') return
    assert.equal(admitted.binding.contextWindowTokens, 1048576)
    context.run.modelSubscriptionId = id
    context.run.modelSubscriptionEpoch = 7
    context.run.modelFundingVersion = 'funding-1'
    context.run.modelSubscriptionModel = 'k3'
    context.run.modelContextWindowTokens = 262144
    const resumed = await resolveRunSubscriptionBinding(deps, context)
    assert.equal(resumed.kind === 'subscription' && resumed.binding.contextWindowTokens, 262144)
    subscription.credentialEpoch++
    assert.equal((await resolveRunSubscriptionBinding(deps, context)).kind, 'unavailable')
    delete context.run.modelSubscriptionId
    delete context.run.modelSubscriptionEpoch
    delete context.run.modelContextWindowTokens
    capacity = undefined
    const unknown = await resolveRunSubscriptionBinding(deps, context)
    assert.equal(unknown.kind === 'subscription' && unknown.binding.contextWindowTokens, 262144)
  } finally { adapter.discoverModels = original }
})

test('Kimi model denial records a model restriction without changing account health', async () => {
  let restriction: unknown
  const deps = depsWith()
  Object.assign(deps.prisma, {
    modelSubscription: {
      findUnique: async () => ({ credentialEpoch: 7, status: 'active' }),
      findFirst: async () => ({ id: '11111111-1111-4111-8111-111111111111', credentialEpoch: 7, status: 'active' }),
    },
    modelSubscriptionModelRestriction: { upsert: async (input: unknown) => { restriction = input } },
  })
  const context = baseContext({ provider: 'subscription/kimi', model: 'k3' })
  context.run.modelSubscriptionId = '11111111-1111-4111-8111-111111111111'
  context.run.modelSubscriptionEpoch = 7
  await noteSubscriptionFailureWithClaim(deps, context, {
    error: new ProviderHttpError('Model refused', { statusCode: 401, providerCode: 'model_access_denied' }),
    messageText: 'untrusted diagnostic must not be persisted',
  })
  assert.ok(restriction)
  assert.equal(JSON.stringify(restriction).includes('untrusted diagnostic'), false)
  assert.match(JSON.stringify(restriction), /k3/)
})


test('a model-specific admission refusal points to models rather than account reconnection', () => {
  const notice = subscriptionUnavailableNotice({ reason: 'K3 is unavailable', isOwnerViewing: true, remedy: 'models' })
  assert.match(notice, /Refresh models/)
  assert.doesNotMatch(notice, /Reconnect/)
})


test('every inference stage refuses a credential generation newer than the run pin', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const deps = depsWith({ subscription: { id, provider: 'kimi', status: 'active', credentialEpoch: 8,
    userId: USER_ID, organizationId: ORGANIZATION_ID } })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: CREDENTIAL_NAME, bundle: { accessToken: 'test-only-key' } })
  Object.assign(deps.prisma, {
    modelSubscriptionCredential: { findUnique: async () => credentialPointer() },
  })
  await assert.rejects(resolveStageProviderConfig(deps.prisma, {
    modelConfig: {} as never, organizationId: ORGANIZATION_ID, providerKey: 'subscription/kimi', requestedModel: 'k3',
    routeSource: 'direct', subscription: { subscriptionId: id, ownerUserId: USER_ID, epoch: 7, secretStore: secrets },
  }), /personal subscription changed/)
})

test('continuations and restarts inherit the original funding pins and cannot adopt a replacement grant', async () => {
  for (const lineage of ['continuationOfRunId', 'restartOfRunId'] as const) {
    const context = baseContext({ modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
      provider: 'subscription/glm' })
    context.run[lineage] = 'previous-run'
    const deps = depsWith({ subscription: { provider: 'glm' } })
    Object.assign(deps.prisma, { run: { findUnique: async ({ where }: { where: { id: string } }) => {
      assert.equal(where.id, 'previous-run')
      return { agentId: context.agent.id, modelSubscriptionId: context.agent.modelSubscriptionId,
        modelSubscriptionEpoch: 7, modelFundingVersion: 'previous-funding', modelSubscriptionModel: 'glm-4.6',
        modelContextWindowTokens: 262144 }
    } } })
    assert.equal((await resolveRunSubscriptionBinding(deps, context)).kind, 'unavailable')
    assert.equal(context.run.modelFundingVersion, 'previous-funding')
    assert.equal(context.run.modelSubscriptionEpoch, 7)
    assert.equal(context.run.modelSubscriptionModel, 'glm-4.6')
  }
})
