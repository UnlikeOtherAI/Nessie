import assert from 'node:assert/strict'
import test from 'node:test'

import type { ModelConfig } from '@nessie/config'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { buildContextPlan } from '../context-window.js'
import { resolveRunInputTokenLimit } from '../inference-output-capacity.js'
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

test('a slow catalogue is abandoned and a route outside Ledger is never asked', async (t) => {
  const fetch = globalThis.fetch
  t.after(() => { globalThis.fetch = fetch })
  const input = { modelConfig, organizationId: 'org-1', providerKey: 'openai', requestedModel: 'gpt-6.1-sol' }
  let answerLate: (response: Response) => void = () => {}
  globalThis.fetch = () => new Promise<Response>((resolve) => { answerLate = resolve })
  assert.equal(await resolveRunInputTokenLimit(deps.prisma, input, 20), undefined)
  answerLate(catalog(300_000))

  globalThis.fetch = async () => { throw new Error('unexpected catalogue request') }
  assert.equal(await resolveRunInputTokenLimit(deps.prisma, {
    ...input, modelConfig: { ...modelConfig, baseUrl: 'https://api.openai.com/v1' },
  }), undefined)
})
