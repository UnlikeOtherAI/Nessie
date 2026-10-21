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
