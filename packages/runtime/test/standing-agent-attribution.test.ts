import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { attributionFromActorContext } from '../src/ledger.js'
import { completeLedgerAttribution } from '../src/ledger-attribution.js'
import { createModelClient } from '../src/model.js'
import { mockInferenceTransport } from './mock-inference-transport.js'

test('standing Clients inference attributes the real manager without lending human tool identity', async (t) => {
  const manager = randomUUID()
  const agent = randomUUID()
  const context = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: agent },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() },
    actionContext: { agentId: agent, requestId: randomUUID(), billingOrigin: {
      userId: manager, uoaIdentity: { subject: 'manager-sub', organizationId: 'exact-org',
        teamId: 'selected-team', tokenVersion: 7 },
    } },
  })
  const paid = completeLedgerAttribution(attributionFromActorContext(context, { runId: randomUUID() }))
  assert.equal(paid.userId, manager)
  assert.equal(paid.actorId, agent)
  assert.equal(paid.actorType, 'agent')
  assert.equal(paid.uoaIdentity?.teamId, 'selected-team')
  assert.equal(context.actionContext.effectiveUserId, undefined)
  assert.equal(context.actionContext.uoaIdentity, undefined)
  assert.throws(() => attributionFromActorContext({ ...context, actor: { actorType: 'user', actorId: manager } }),
    /independent billing origin/)
  let calls = 0
  mockInferenceTransport(t)
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ finish_reason: 'stop', message: { content: 'Navrhuji odpověď.' } }],
    usage: { completion_tokens: 1, prompt_tokens: 2, total_tokens: 3 },
  }))
  try {
    const client = createModelClient({ apiKey: 'synthetic-token', baseUrl: 'https://fixture.test/v1',
      provider: 'openai' }, { requestHeaders: async (usage) => {
      calls += 1
      assert.equal(usage.userId, manager)
      assert.equal(usage.actorType, 'agent')
      return { 'X-Nessie-Context': 'synthetic-signed-context' }
    } })
    await client.chat([{ role: 'user', content: 'helo potřebuju pomoct s objednavkou' }], { usage: paid })
    assert.equal(calls, 1)
  } finally { globalThis.fetch = previousFetch }
})

const configuredContext = () => {
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const agentId = randomUUID()
  return AuthorizedActionContextSchema.parse({
    actor: { actorType: 'agent', actorId: agentId },
    tenant: { organizationId, teamId },
    actionContext: { agentId, requestId: randomUUID(), authorizerOrigin: {
      organizationId, teamId, userId: randomUUID(),
      uoaIdentity: { subject: 'trigger-authorizer', organizationId: 'captured-org',
        teamId: 'captured-team', tokenVersion: 9, assuranceCredentialId: randomUUID() },
    } },
  })
}

test('configured event inference pays under its saved authorizer while remaining agent-authored', async (t) => {
  const context = configuredContext()
  const before = structuredClone(context)
  const runId = randomUUID()
  const paid = attributionFromActorContext(context, { runId })
  mockInferenceTransport(t)
  const previousFetch = globalThis.fetch
  let dispatches = 0
  let signatures = 0
  globalThis.fetch = async () => {
    dispatches += 1
    return new Response(JSON.stringify({
      choices: [{ finish_reason: 'stop', message: { content: 'Bug; střední priorita.' } }],
      usage: { completion_tokens: 3, prompt_tokens: 2, total_tokens: 5 },
    }))
  }
  try {
    const client = createModelClient({ apiKey: 'synthetic-token', baseUrl: 'https://fixture.test/v1',
      provider: 'openai' }, { requestHeaders: async (usage) => {
      signatures += 1
      assert.equal(usage.userId, context.actionContext.authorizerOrigin?.userId)
      assert.equal(usage.actorId, context.actor.actorId)
      assert.equal(usage.actorType, 'agent')
      assert.equal(usage.runId, runId)
      assert.equal(usage.teamId, context.tenant.teamId)
      assert.deepEqual(usage.uoaIdentity, context.actionContext.authorizerOrigin?.uoaIdentity)
      return { 'X-Nessie-Context': 'synthetic-signed-context' }
    } })
    assert.equal(await client.chat([{ role: 'user', content: 'novy bug, mrkni pls' }], { usage: paid }),
      'Bug; střední priorita.')
    assert.equal(signatures, 1)
    assert.equal(dispatches, 1)
    assert.deepEqual(context, before)
    assert.equal(context.actionContext.effectiveUserId, undefined)
    assert.equal(context.actionContext.uoaIdentity, undefined)
  } finally { globalThis.fetch = previousFetch }
})

test('configured billing refuses cross-tenant origins and never invents a missing authorizer', () => {
  for (const field of ['organizationId', 'teamId'] as const) {
    const context = configuredContext()
    context.actionContext.authorizerOrigin![field] = randomUUID() as never
    assert.throws(() => attributionFromActorContext(context), /configured billing authorizer/)
  }
  const missing = configuredContext()
  delete missing.actionContext.authorizerOrigin
  assert.throws(() => completeLedgerAttribution(attributionFromActorContext(missing, { runId: randomUUID() })),
    /non-empty user_id attribution/)
})

test('human-directed work and explicitly captured independent payers retain their billing identities', () => {
  const context = configuredContext()
  const caller = randomUUID()
  context.actionContext.effectiveUserId = caller as never
  assert.equal(attributionFromActorContext(context).userId, caller)
  delete context.actionContext.effectiveUserId
  context.actionContext.billingOrigin = { userId: caller as never }
  assert.equal(attributionFromActorContext(context).userId, caller)
})
