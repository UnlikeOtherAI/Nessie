import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { buildContextPlan } from '../context-window.js'
import { INPUT_LIMIT_DEADLINE_MS, resolveRunInputTokenLimit } from '../inference-output-capacity.js'
import { admitOrganisationModelWindow } from './organisation-model.js'
import type { RunContext } from './types.js'

const modelConfig = {
  apiKey: 'fixture', baseUrl: 'https://ledger.unlikeotherai.com/v1/openai', modelName: 'gpt-6.1-sol',
  provider: 'openai',
} as ModelConfig
const deps = { ledgerIdentity: null, prisma: { $queryRaw: async () => [] } as unknown as PrismaClient }
const payload = {
  actorContext: {
    actionContext: { effectiveUserId: 'user-1' }, actor: { actorId: 'user-1', actorType: 'user' },
    tenant: { organizationId: 'org-1' },
  },
} as unknown as Pick<RunExecuteJobPayload, 'actorContext'>

const contextFor = (): RunContext => ({
  agent: { agentKind: 'shared', id: 'agent-1', model: 'gpt-6.1-sol', provider: 'openai' },
  channel: { organizationId: 'org-1' },
  run: { id: 'run-1' },
} as unknown as RunContext)

const catalog = (maxInputTokens: unknown) => Response.json({ data: [
  { id: 'gpt-6.1-sol', kind: 'service', service: { id: 'openai', name: 'OpenAI' }, max_input_tokens: maxInputTokens },
] })

const triggerFor = (context: RunContext): number => buildContextPlan({
  model: context.agent.model, contextWindowTokens: context.run.modelContextWindowTokens, toolSchemaTokens: 0,
}).triggerTokens

const tableTrigger = buildContextPlan({ model: 'gpt-6.1-sol', toolSchemaTokens: 0 }).triggerTokens

test('the input limit Ledger publishes wins over the worker table', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://ledger.unlikeotherai.com/v1/models')
    return catalog(300_000)
  }
  const context = contextFor()
  await admitOrganisationModelWindow(deps, payload, context, modelConfig)
  assert.equal(context.run.modelContextWindowTokens, 300_000)
  assert.ok(triggerFor(context) < tableTrigger)
})

test('a missing, malformed or unreadable limit leaves the run on the worker table', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  const answers: Array<() => Promise<Response>> = [
    ...[undefined, null, '300000', 0, -1, 2.5].map((value) => async () => catalog(value)),
    async () => new Response('unavailable', { status: 503 }),
    async () => { throw new Error('unreachable') },
  ]
  for (const answer of answers) {
    globalThis.fetch = answer
    const context = contextFor()
    await admitOrganisationModelWindow(deps, payload, context, modelConfig)
    assert.equal(context.run.modelContextWindowTokens, undefined)
    assert.equal(triggerFor(context), tableTrigger)
  }
})

test('a slow catalogue read is aborted at the deadline and the run plans with the table', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let requested: (signal: AbortSignal) => void = () => {}
  const inFlight = new Promise<AbortSignal>((resolve) => { requested = resolve })
  // Like fetch itself: it never answers, and rejects only when its signal aborts.
  globalThis.fetch = (_url, init) => new Promise<Response>((_resolve, reject) => {
    const signal = init!.signal!
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    requested(signal)
  })
  const context = contextFor()
  const admission = admitOrganisationModelWindow(deps, payload, context, modelConfig)
  const signal = await inFlight
  t.mock.timers.tick(INPUT_LIMIT_DEADLINE_MS - 1)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1)
  assert.equal(signal.aborted, true)
  await admission
  assert.equal(context.run.modelContextWindowTokens, undefined)
  assert.equal(triggerFor(context), tableTrigger)
})

test('a route outside Ledger is never asked for a limit', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  globalThis.fetch = async () => { throw new Error('unexpected catalogue request') }
  assert.equal(await resolveRunInputTokenLimit(deps.prisma, {
    modelConfig: { ...modelConfig, baseUrl: 'https://api.openai.com/v1' },
    organizationId: 'org-1', providerKey: 'openai', requestedModel: 'gpt-6.1-sol',
  }), undefined)
})
