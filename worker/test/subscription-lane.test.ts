import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createInMemorySubscriptionSecretStore, requireSubscriptionAdapter,
  SUBSCRIPTION_ERROR_CODES } from '@nessie/model-subscriptions'
import { ProviderHttpError, type HumanAuthorityAdmission, type HumanAuthorityScope } from '@nessie/runtime'
import { HumanAuthorityDeferredError } from '../src/run/human-authority.js'
import { noteSubscriptionFailure } from '../src/run/execute/subscription-health.js'
import { resolveStageProviderConfig } from '../src/run/inference-provider.js'
import { applyBudgetGate, createBudgetBlockedProbe } from '../src/run/execute/budget-gate.js'
import { resolveRunSubscriptionBinding, subscriptionUnavailableNotice } from '../src/run/execute/subscription-binding.js'
import type { ExecutionDependencies, RunContext } from '../src/run/execute/types.js'

/**
 * The lane decision: which purse a run spends, and what the organization budget
 * is allowed to do about it.
 *
 * Spec: docs/plans/2026-09-02-personal-model-subscriptions.md §2.4.
 */

const baseContext = (agent: Partial<RunContext['agent']>): RunContext => ({
  agent: {
    agentKind: 'shared',
    effort: 'medium',
    executionMode: 'inference',
    id: 'agent-1',
    model: 'glm-4.6',
    name: 'Test',
    ownerUserId: 'user-1',
    parentAgentId: null,
    provider: null,
    runLimits: null,
    systemPrompt: null,
    ...agent,
  },
  channel: { id: 'chan-1', organizationId: 'org-1' },
  run: { id: 'run-1', threadId: 'thread-1' },
} as unknown as RunContext)

const depsWith = (overrides: Record<string, unknown> = {}): ExecutionDependencies => ({
  prisma: {
    agent: { findFirst: async () => ({ systemManaged: false, teamId: null, visibility: 'team',
      ownerUserId: 'user-1', modelFundingVersion: 'funding-1',
      modelSubscriptionId: '11111111-1111-4111-8111-111111111111', provider: `subscription/${(overrides.subscription as { provider?: string })?.provider ?? 'glm'}`,
      model: overrides.model ?? 'glm-4.6' }) },
    modelSubscriptionAgentGrant: { findUnique: async () => overrides.subscription ? {
      supplierUserId: 'user-1', subscriptionId: '11111111-1111-4111-8111-111111111111',
      version: 'funding-1', model: overrides.model ?? 'glm-4.6',
      provider: `subscription/${(overrides.subscription as { provider?: string })?.provider ?? 'glm'}`,
    } : null },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    modelSubscription: {
      findFirst: async () => overrides.subscription ?? null,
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
    organizationId: 'org-1', provider: 'glm', status: 'active', userId: 'user-1',
  } })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: 'test-only', bundle: { accessToken: 'test-only-key' } })
  deps.subscriptionSecrets = secrets
  Object.assign(deps.prisma, {
    modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'test-only' }) },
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
  assert.equal(resolution.binding.ownerUserId, 'user-1')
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
      organizationId: 'org-1', provider: 'glm', status: 'active', userId: 'user-1',
    } })
    const secrets = createInMemorySubscriptionSecretStore()
    await secrets.write({ name: 'test-only', bundle: { accessToken: 'test-only-key' } })
    deps.subscriptionSecrets = secrets
    Object.assign(deps.prisma, {
      modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'test-only' }) },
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
    { actorContext: { tenant: { organizationId: 'org-1' } } } as never,
    { organizationPays: false },
  )
  assert.deepEqual(verdict, { blocked: false })
})


test('the mid-run budget probe never pauses a run the organization is not paying for', async (t) => {
  // Any read of the store would be the probe consulting the organisation's
  // budget; the probe swallows that error, so the touch itself is the signal.
  const touched: string[] = []
  const prisma = new Proxy({}, {
    get: (_target, key) => {
      touched.push(String(key))
      throw new Error('budget evaluation must not run for a run the organization does not pay for')
    },
  })
  t.mock.timers.enable({ apis: ['Date'] })
  const probe = createBudgetBlockedProbe(
    { prisma } as unknown as ExecutionDependencies,
    baseContext({ provider: 'local/ollama' }),
    { actorContext: { tenant: { organizationId: 'org-1' } } } as never,
    { organizationPays: false },
  )
  t.mock.timers.tick(31_000)
  assert.equal(await probe(), false)
  assert.deepEqual(touched, [])
})

test('Kimi admission pins confirmed capacity, conservatively bounds unknown capacity and never grows a resumed pin', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  const subscription = { id, credentialEpoch: 7, organizationId: 'org-1', provider: 'kimi',
    status: 'active', userId: 'user-1' }
  const deps = depsWith({ subscription, model: 'k3' })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: 'test-only', bundle: { accessToken: 'test-only-key' } })
  deps.subscriptionSecrets = secrets
  Object.assign(deps.prisma, {
    modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'test-only' }) },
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
    modelSubscription: { findUnique: async () => ({ credentialEpoch: 7, status: 'active' }) },
    modelSubscriptionModelRestriction: { upsert: async (input: unknown) => { restriction = input } },
  })
  const context = baseContext({ provider: 'subscription/kimi', model: 'k3' })
  context.run.modelSubscriptionId = '11111111-1111-4111-8111-111111111111'
  context.run.modelSubscriptionEpoch = 7
  await noteSubscriptionFailure(deps, context, {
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
    userId: 'user-1', organizationId: 'org-1' } })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: 'test-only', bundle: { accessToken: 'test-only-key' } })
  Object.assign(deps.prisma, {
    modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'test-only' }) },
  })
  await assert.rejects(resolveStageProviderConfig(deps.prisma, {
    modelConfig: {} as never, organizationId: 'org-1', providerKey: 'subscription/kimi', requestedModel: 'k3',
    routeSource: 'direct', subscription: { subscriptionId: id, ownerUserId: 'user-1', epoch: 7, secretStore: secrets },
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

test('admitted, continued and restarted legacy Codex selections fail closed without vault or Ledger fallback', async () => {
  const id = '11111111-1111-4111-8111-111111111111'
  for (const lineage of [null, 'continuationOfRunId', 'restartOfRunId'] as const) {
    const deps = depsWith({ subscription: { id, provider: 'openai_codex', status: 'disconnected',
      credentialEpoch: 8, organizationId: 'org-1', userId: 'user-1' } })
    const context = baseContext({ modelSubscriptionId: id, provider: 'subscription/openai_codex' })
    const pin = { agentId: context.agent.id, modelSubscriptionId: id, modelSubscriptionEpoch: 7,
      modelFundingVersion: 'funding-1', modelSubscriptionModel: 'glm-4.6', modelContextWindowTokens: 262144 }
    if (lineage) context.run[lineage] = 'previous-run'
    else Object.assign(context.run, pin)
    Object.assign(deps.prisma, { run: { findUnique: async () => pin },
      modelSubscriptionCredential: { findUnique: async () => { throw new Error('must not resolve credential pointer') } } })
    deps.subscriptionSecrets = { read: async () => { throw new Error('must not read vault') },
      write: async () => { throw new Error('must not write vault') }, remove: async () => undefined }
    const resolution = await resolveRunSubscriptionBinding(deps, context)
    assert.equal(resolution.kind, 'unavailable', 'retired selection must never become the Ledger lane')
    if (resolution.kind !== 'unavailable') return
    assert.match(resolution.reason, /Connect ChatGPT on your computer/)
    assert.equal(resolution.remedy, 'computer')
    const notice = subscriptionUnavailableNotice({ reason: resolution.reason, isOwnerViewing: true,
      remedy: resolution.remedy })
    assert.doesNotMatch(notice, /Reconnect/)
    assert.equal(context.run.modelSubscriptionId, id)
    assert.equal(context.run.modelSubscriptionEpoch, 7)
    // Already-pinned inference stages also reject before any deployment route.
    await assert.rejects(resolveStageProviderConfig(deps.prisma, {
      modelConfig: {} as never, organizationId: 'org-1', providerKey: 'subscription/openai_codex',
      requestedModel: 'legacy-model', routeSource: 'direct', subscription: {
        subscriptionId: id, ownerUserId: 'user-1', epoch: 7, secretStore: deps.subscriptionSecrets,
      },
    }), { code: 'MODEL_SUBSCRIPTION_PROVIDER_RETIRED' })
  }
})

test('retired selections retain the computer repair action even after grant/pointer removal', async () => {
  const context = baseContext({ modelSubscriptionId: null, provider: 'subscription/openai_codex' })
  const resolution = await resolveRunSubscriptionBinding(depsWith(), context)
  assert.equal(resolution.kind, 'unavailable')
  if (resolution.kind === 'unavailable') {
    assert.equal(resolution.remedy, 'computer')
    assert.match(resolution.reason, /Connect ChatGPT on your computer/)
  }
})

const privateTierDeps = () => ({
  prisma: {
    modelSubscriptionAgentGrant: { findUnique: async () => ({
      supplierUserId: 'user-1', subscriptionId: null, version: 'choice-1', modelTier: 'low',
      model: null, provider: null, localInferenceBindingId: null,
    }) },
  },
} as unknown as ExecutionDependencies)

const builtInContext = () => {
  const context = baseContext({ model: 'shared-model', provider: 'openrouter', systemManaged: true,
    modelTier: 'high' } as never)
  Object.assign(context, { soleReaderUserId: 'user-1' })
  Object.assign(context.channel, { owningTeamId: 'team-1' })
  return context
}

test('a built-in’s private tier replaces its shared tier on the organisation lane', async () => {
  const context = builtInContext()
  const resolution = await resolveRunSubscriptionBinding(privateTierDeps(), context)
  assert.equal(resolution.kind, 'ledger')
  // The tier is resolved at funding admission; no model is named here.
  assert.deepEqual([context.agent.modelTier, context.agent.provider, context.agent.model,
    context.agent.modelSubscriptionId], ['low', null, null, null])
})

const ownerIdentity = { subject: 'uoa-user-1', organizationId: 'uoa-org', teamId: 'uoa-team',
  tokenVersion: 3, assuranceCredentialId: '22222222-2222-4222-8222-222222222222' }

/** A UOA-bound organisation: an identity-less entitlement read there is always a denial. */
const uoaOwnerLane = async (t: { after: (fn: () => void) => void }, requesterUserId: string,
  decision: Awaited<ReturnType<HumanAuthorityAdmission>>) => {
  const deps = depsWith({ subscription: { credentialEpoch: 2, id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-1', provider: 'glm', status: 'active', userId: 'user-1' } })
  const secrets = createInMemorySubscriptionSecretStore()
  await secrets.write({ name: 'test-only', bundle: { accessToken: 'test-only-key' } })
  deps.subscriptionSecrets = secrets
  Object.assign(deps.prisma, {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'test-only' }) },
    modelSubscriptionModelRestriction: { findMany: async () => [] },
  })
  const scopes: HumanAuthorityScope[] = []
  deps.humanAuthorityAdmission = (async (scope: HumanAuthorityScope) => {
    scopes.push(scope)
    return decision
  }) as HumanAuthorityAdmission
  const adapter = requireSubscriptionAdapter('glm')
  const original = adapter.discoverModels
  adapter.discoverModels = async () => [{ model: 'glm-4.6', displayName: 'glm-4.6', availability: 'listed' }]
  t.after(() => { adapter.discoverModels = original })
  const context = baseContext({ modelSubscriptionId: '11111111-1111-4111-8111-111111111111',
    provider: 'subscription/glm' })
  Object.assign(context.channel, { teamId: 'team-1', owningTeamId: 'team-1' })
  context.originalHumanActor = {
    actor: { actorType: 'user', actorId: requesterUserId, roles: ['member'] },
    tenant: { organizationId: 'org-1', teamId: 'team-1' },
    actionContext: { requestId: 'request-1', ...(requesterUserId === 'user-1' ? { uoaIdentity: ownerIdentity } : {}) },
  } as RunContext['originalHumanActor']
  return { deps, context, scopes }
}

const ownerAllowed = { status: 'allowed', recheckBy: null, entitlements: { kind: 'uoa', organizationId: 'org-1',
  userId: 'user-1', organizationRole: 'member', teamIds: ['team-1'], teamRoles: { 'uoa-team': 'member' } } } as const

test('in a UOA organisation the plan owner’s own run proves their standing with its captured sign-in', async (t) => {
  const { deps, context, scopes } = await uoaOwnerLane(t, 'user-1', ownerAllowed)
  const resolution = await resolveRunSubscriptionBinding(deps, context)
  assert.equal(resolution.kind, 'subscription')
  assert.deepEqual(scopes[0], { organizationId: 'org-1', teamId: 'team-1', userId: 'user-1',
    uoaIdentity: ownerIdentity })
  if (resolution.kind !== 'subscription') return
  // Funding and credential admission must preserve custody across the vault wait.
  const before = scopes.length
  const store = deps.subscriptionSecrets!
  const read = store.read.bind(store)
  let scopesAtRead = before
  let revokeAtRead = false
  let revoked = false
  const admission = deps.humanAuthorityAdmission!
  deps.humanAuthorityAdmission = async scope => {
    const allowed = await admission(scope)
    return revoked ? { status: 'denied', interactionRequired: true } : allowed
  }
  store.read = async name => {
    const bundle = await read(name)
    scopesAtRead = scopes.length
    revoked = revokeAtRead
    return bundle
  }
  const dispatch = () => resolveStageProviderConfig(deps.prisma, {
    modelConfig: {} as never, organizationId: 'org-1',
    providerKey: 'subscription/glm', requestedModel: 'glm-4.6', routeSource: 'direct',
    subscription: { subscriptionId: resolution.binding.subscriptionId, ownerUserId: 'user-1', epoch: 2,
      secretStore: store,
      funding: { pin: resolution.binding.fundingPin, ownerAuthority: resolution.binding.ownerAuthority } } })
  await dispatch()
  assert.ok(scopesAtRead > before, 'owner admission precedes the vault read')
  assert.ok(scopes.length > scopesAtRead, 'owner admission follows the vault read')
  revokeAtRead = true
  await assert.rejects(dispatch(), { code: SUBSCRIPTION_ERROR_CODES.OWNER_INACTIVE })
  for (const scope of scopes.slice(before)) assert.deepEqual(scope, {
    organizationId: 'org-1', teamId: 'team-1', userId: 'user-1', uoaIdentity: ownerIdentity,
  })
})

test('a run somebody else started cannot stand in for the plan owner, and says who can fix it', async (t) => {
  const { deps, context, scopes } = await uoaOwnerLane(t, 'user-2', { status: 'denied', interactionRequired: true })
  const resolution = await resolveRunSubscriptionBinding(deps, context)
  assert.equal(scopes[0]?.uoaIdentity, undefined, 'the requester’s sign-in never stands in for the owner')
  assert.equal(resolution.kind, 'unavailable')
  if (resolution.kind !== 'unavailable') return
  assert.equal(resolution.remedy, 'owner_access')
  const owner = subscriptionUnavailableNotice({ reason: resolution.reason, isOwnerViewing: true,
    remedy: resolution.remedy })
  assert.match(owner, /could not be confirmed\. Sign out and back in/)
  assert.doesNotMatch(owner, /Reconnect/)
  assert.match(subscriptionUnavailableNotice({ reason: resolution.reason, isOwnerViewing: false,
    ownerName: 'Ondrej', remedy: resolution.remedy }), /Choose your own model for this agent, or ask Ondrej/)
})

test('a UOA outage retries the run instead of refusing it', async (t) => {
  const { deps, context } = await uoaOwnerLane(t, 'user-1', { status: 'unavailable' })
  await assert.rejects(resolveRunSubscriptionBinding(deps, context), HumanAuthorityDeferredError)
})
