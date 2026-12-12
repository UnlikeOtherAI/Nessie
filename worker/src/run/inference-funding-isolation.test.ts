import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createInMemorySubscriptionSecretStore } from '@nessie/model-subscriptions'
import { isCreditsExhaustedError } from '@nessie/runtime'
import { runInferenceGraph } from './inference.js'
import { createProviderRequestHeadersResolver } from './inference-identity.js'
import {
  AGENT_ID, ORGANIZATION_ID, actorContext, attribution, ledgerInferenceCatalogResponse, modelConfig,
} from './inference-ledger.fixture.js'
import { routeInferenceTo } from './inference-transport.fixture.js'

beforeEach(routeInferenceTo(() => globalThis.fetch))

test('empty Ledger credits refuse paid inference while a personal subscription still answers', async (t) => {
  let providerQueries = 0
  let ledgerCalls = 0
  let personalCalls = 0
  let signingCalls = 0
  let status = 'active'
  const subscriptionId = '66666666-6666-4666-8666-666666666666'
  const ownerUserId = actorContext.actor.actorId
  const prisma = {
    $queryRaw: async () => {
      providerQueries += 1
      return [{ authSecretRef: null, baseUrl: 'https://ledger.unlikeotherai.com/v1',
        connectorKind: 'compiled', id: '77777777-7777-4777-8777-777777777777' }]
    },
    modelSubscription: { findFirst: async () => ({ id: subscriptionId, status, provider: 'glm',
      userId: ownerUserId, organizationId: ORGANIZATION_ID, credentialEpoch: 7 }) },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null }) },
    modelSubscriptionCredential: { findUnique: async () => ({ vaultSecretName: 'funding-eval' }) },
  } as unknown as PrismaClient
  const secretStore = createInMemorySubscriptionSecretStore()
  await secretStore.write({ name: 'funding-eval', bundle: { accessToken: 'personal-eval-only' } })
  const requestHeadersForProvider = createProviderRequestHeadersResolver({ attribution,
    ledgerIdentity: { requestHeaders: async () => {
      signingCalls += 1
      return { 'X-Nessie-Context': 'test-signed-context', 'X-UOA-Delegation': 'test-delegation' }
    } },
  })
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    const catalogue = ledgerInferenceCatalogResponse(url, init)
    if (catalogue) return catalogue
    const target = new URL(url)
    if (target.hostname === 'ledger.unlikeotherai.com') {
      ledgerCalls += 1
      return Response.json({ error: { code: 'budget_exceeded', message: 'No prepaid credits remain' } },
        { status: 402 })
    }
    assert.equal(target.href, 'https://api.z.ai/api/coding/paas/v4/chat/completions')
    personalCalls += 1
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('authorization'), 'Bearer personal-eval-only')
    assert.equal(headers.has('x-nessie-context'), false)
    assert.equal(headers.has('x-uoa-delegation'), false)
    return Response.json({ id: 'personal-eval', model: 'glm-4.6',
      choices: [{ message: { role: 'assistant', content: 'Personal subscription still works' },
        finish_reason: 'stop' }], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } })
  })
  const common = { actorContext, baseMessages: [{ role: 'user' as const, content: 'Hello' }],
    modelConfig, organizationId: ORGANIZATION_ID, requestHeadersForProvider, stream: false }
  await assert.rejects(runInferenceGraph(prisma, { ...common,
    agent: { id: AGENT_ID, model: 'mistral-large', provider: 'mistral', routingProfileId: null },
  }), (error: unknown) => isCreditsExhaustedError(error))
  assert.equal(ledgerCalls, 1)
  assert.equal(personalCalls, 0)
  const queriesAfterRefusal = providerQueries
  const signaturesAfterRefusal = signingCalls
  const personal = { ...common,
    agent: { id: AGENT_ID, model: 'glm-4.6', provider: 'subscription/glm', routingProfileId: null },
    subscription: { subscriptionId, ownerUserId, epoch: 7, secretStore } }
  const result = await runInferenceGraph(prisma, personal)
  assert.equal(result.status, 'completed')
  assert.equal(result.finalAnswer, 'Personal subscription still works')
  assert.equal(result.invocations.length, 1)
  assert.equal(personalCalls, 1)
  assert.equal(ledgerCalls, 1)
  assert.equal(providerQueries, queriesAfterRefusal, 'personal funding must not consult Ledger routing')
  assert.equal(signingCalls, signaturesAfterRefusal, 'personal calls must not request delegated Ledger identity')

  status = 'disconnected'
  await assert.rejects(runInferenceGraph(prisma, personal), /not active/)
  assert.equal(ledgerCalls, 1, 'a disconnected subscription must not fall back to paid Ledger')
  assert.equal(personalCalls, 1, 'revocation must stop the next personal dispatch')
})
