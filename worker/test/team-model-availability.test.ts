import assert from 'node:assert/strict'
import test from 'node:test'

import { AGENT_MODEL_TIER_ERROR_CODES, BUILT_IN_MODEL_TIER_PLAN, type ModelTierLadder } from '@nessie/schemas'
import { AgentModelSelectionError } from '@nessie/team-admin'

import { runAgentCreateTool } from '../src/run/pa-tools/provisioning.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../src/run/inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

const teamId = '11111111-1111-4111-8111-111111111111'
const organizationId = '22222222-2222-4222-8222-222222222222'
const userId = '33333333-3333-4333-8333-333333333333'

/** A team under the EU residency whose installation plan offers `euLadder` there. */
const contextFor = (euLadder: ModelTierLadder) => ({
  actorContext: {
    actionContext: { requestId: 'request-1' },
    actor: { actorId: userId, actorType: 'user' },
    tenant: { organizationId, teamId },
  },
  agentId: '44444444-4444-4444-8444-444444444444',
  agentKind: 'personal_assistant',
  channel: { id: '55555555-5555-4555-8555-555555555555', organizationId, owningTeamId: teamId, teamId },
  ledgerIdentity: null,
  prisma: {
    installationSetting: { findUnique: async () => ({ value: {
      ...BUILT_IN_MODEL_TIER_PLAN,
      ladders: { eu: euLadder, eu_us: euLadder, global: [] },
    } }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null, role: 'owner' }) },
    scopedSetting: { findMany: async () => [{ locked: false, scope: 'organization', teamId: null, value: 'eu' }] },
  },
}) as never

const withLedger = async (body: () => Promise<void>): Promise<void> => {
  const originalFetch = globalThis.fetch
  const originalPublicUrl = process.env.LEDGER_PUBLIC_URL
  const originalBaseUrl = process.env.NESSIE_MODEL_BASE_URL
  const originalApiKey = process.env.NESSIE_MODEL_API_KEY
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.example'
  process.env.NESSIE_MODEL_BASE_URL = 'https://ledger.example/v1/chat/completions'
  process.env.NESSIE_MODEL_API_KEY = 'lk_test'
  // The catalogue is unreadable: no assignment is dropped for it, so the
  // offers are exactly the plan's ladder.
  globalThis.fetch = (async () => new Response('unavailable', { status: 503 })) as typeof fetch
  try {
    await body()
  } finally {
    globalThis.fetch = originalFetch
    if (originalPublicUrl === undefined) delete process.env.LEDGER_PUBLIC_URL
    else process.env.LEDGER_PUBLIC_URL = originalPublicUrl
    if (originalBaseUrl === undefined) delete process.env.NESSIE_MODEL_BASE_URL
    else process.env.NESSIE_MODEL_BASE_URL = originalBaseUrl
    if (originalApiKey === undefined) delete process.env.NESSIE_MODEL_API_KEY
    else process.env.NESSIE_MODEL_API_KEY = originalApiKey
  }
}

const refusedWith = (code: string) => (error: unknown) =>
  error instanceof AgentModelSelectionError && error.code === code

const LOW_ONLY: ModelTierLadder = [{ effort: 'none', model: 'ministral-8b-2512', provider: 'mistral', tier: 'low' }]

test('agent_create refuses a named organisation-paid model: only a tier names those', async () => {
  await withLedger(() => assert.rejects(
    runAgentCreateTool(contextFor(LOW_ONLY), { model: 'gpt-5-mini', name: 'Helper', provider: 'ledger-openai' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_REQUIRED),
  ))
})

test('agent_create refuses a tier the team is not offered, even though a lower one would run', async () => {
  await withLedger(() => assert.rejects(
    runAgentCreateTool(contextFor(LOW_ONLY), { modelTier: 'high', name: 'Helper' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.TIER_UNAVAILABLE),
  ))
})

test('agent_create refuses any tier when the residency has no model', async () => {
  await withLedger(() => assert.rejects(
    runAgentCreateTool(contextFor([]), { modelTier: 'low', name: 'Helper' }),
    refusedWith(AGENT_MODEL_TIER_ERROR_CODES.RESIDENCY_HAS_NO_MODEL),
  ))
})

test('agent_create refuses a tier sent with a model', async () => {
  await withLedger(() => assert.rejects(
    runAgentCreateTool(contextFor(LOW_ONLY), {
      model: 'kimi-for-coding', modelTier: 'low', name: 'Helper', provider: 'subscription/kimi',
    }),
    refusedWith('AGENT_MODEL_SELECTION_CONFLICT'),
  ))
})
