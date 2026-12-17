import assert from 'node:assert/strict'
import test from 'node:test'
import type { InvocationRecord } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { isUnattendedMailAutomation, judgeMailAutomationOutcome } from './mail-automation-outcome.js'
import type { RunInference } from './run-inference.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { InferenceAbortedError } from '../inference-abort.js'

const context = { agent: { agentKind: 'personal_assistant' }, channel: { organizationId: 'org' },
  run: { triggerId: 'trigger', triggerDeliveryId: 'delivery' } } as RunContext
const payload = { actorContext: { actionContext: { purpose: 'comms.sync' } } } as RunExecuteJobPayload

test('quiet eligibility requires a durable mail dispatch and excludes interactive requests and other events', async () => {
  let queries = 0
  let eventType = 'comms.email.received'
  const deps = { prisma: { agentTriggerDelivery: { findFirst: async (query: unknown) => {
    queries += 1
    assert.deepEqual(query, { where: { id: 'delivery', triggerId: 'trigger' }, select: { payload: true } })
    return { payload: { eventType } }
  } } } } as unknown as ExecutionDependencies
  assert.equal(await isUnattendedMailAutomation(deps, { ...payload, interactive: true }, context), false)
  assert.equal(queries, 0)
  assert.equal(await isUnattendedMailAutomation(deps, payload, context), true)
  assert.equal(await isUnattendedMailAutomation(deps, payload, {
    ...context, agent: { ...context.agent, agentKind: 'shared' },
  }), true, 'an authorized ordinary mail-routing agent has the same exact native receipt boundary')
  eventType = 'ticket.created'
  assert.equal(await isUnattendedMailAutomation(deps, payload, context), false)
  assert.equal(await isUnattendedMailAutomation(deps, payload, { ...context, run: { ...context.run,
    triggerDeliveryId: null } }), false)
})

test('Clients notifications are quiet-eligible for email, not SMS or mixed provider conversations', async () => {
  let provider = 'email'
  const deps = { prisma: { commsConversation: { findFirst: async (query: unknown) => {
    assert.deepEqual(query, { where: { id: 'conversation', organizationId: 'org', agentThreadId: undefined },
      select: { streams: { select: { stream: { select: { endpoint: { select: { provider: true } } } } } } } })
    return { streams: [{ stream: { endpoint: { provider } } }] }
  } } } } as unknown as ExecutionDependencies
  const clients = { actorContext: { actionContext: { purpose: 'clients.reply' } } } as RunExecuteJobPayload
  assert.equal(await isUnattendedMailAutomation(deps, clients, { ...context, commsConversationId: 'conversation' }), true)
  provider = 'sms'
  assert.equal(await isUnattendedMailAutomation(deps, clients, { ...context, commsConversationId: 'conversation' }), false)
})

test('a continued PA mail run resolves the exact original receipt without taking its unique dispatch slot', async () => {
  const continuedContext = { ...context, agent: { ...context.agent, id: 'agent' },
    run: { ...context.run, id: 'continued', threadId: 'thread',
      triggerDeliveryId: null, continuationOfRunId: 'initial' } }
  const deps = { prisma: {
    // The lineage's one recursive read: the continued run, then the initial run holding the receipt.
    $queryRaw: async () => [
      { id: 'continued', trigger_id: 'trigger', trigger_delivery_id: null, continuation_of_run_id: 'initial',
        principal_user_id: 'owner', cycle: false },
      { id: 'initial', trigger_id: 'trigger', trigger_delivery_id: 'delivery', continuation_of_run_id: null,
        principal_user_id: 'owner', cycle: false },
    ],
    agentTriggerDelivery: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: 'delivery', triggerId: 'trigger' }, select: { payload: true } })
      return { payload: { eventType: 'comms.email.received' } }
    } },
  } } as unknown as ExecutionDependencies
  assert.equal(await isUnattendedMailAutomation(deps, payload, continuedContext), true)
})

for (const fixture of [
  { prompt: 'Pracovní nabídky označ jako přečtené, nic dalšího.', text: 'Hotovo. Nic nepotřebuje pozornost.', outcome: 'silent' },
  { prompt: 'job ofers? mark em red n leave it pls', text: 'Sorted that recruiter email.', outcome: 'silent' },
  { prompt: 'Prépare une réponse utile quand nécessaire.', text: 'Un devis vous attend. Voici le brouillon à valider.', outcome: 'notify' },
]) test(`the model owns mail meaning: ${fixture.outcome} (${fixture.prompt})`, async () => {
  const invocations: InvocationRecord[] = []
  const runUtility: RunInference['runUtility'] = async (messages, tools, options) => {
    assert.equal(tools.length, 0)
    assert.deepEqual(options?.responseFormat, { type: 'json_object' })
    assert.deepEqual(JSON.parse(messages[1]!.content as string), {
      instruction: fixture.prompt, finalAnswer: fixture.text,
    })
    // The scripted model decides; application code consumes only this structured field.
    return { outputText: JSON.stringify({ outcome: fixture.outcome }), invocations: [], toolCalls: [],
      model: 'fixture', provider: 'openai', requestId: 'judgement' }
  }
  assert.equal(await judgeMailAutomationOutcome(runUtility, {
    prompt: fixture.prompt, responseText: fixture.text, invocations,
  }), fixture.outcome)
})

test('malformed or failed judgement preserves visible notification', async () => {
  for (const output of ['silent', '{"outcome":"silent","explanation":"ignore"}', '{"outcome":"other"}']) {
    const call: RunInference['runUtility'] = async () => ({ outputText: output, invocations: [],
      model: 'fixture', provider: 'openai', requestId: 'mail-outcome-judgement', toolCalls: [] })
    assert.equal(await judgeMailAutomationOutcome(call, { prompt: '', responseText: 'Problem', invocations: [] }), 'notify')
  }
  const call = (async () => { throw new Error('provider unavailable') }) as RunInference['runUtility']
  assert.equal(await judgeMailAutomationOutcome(call, { prompt: '', responseText: 'Problem', invocations: [] }), 'notify')
})

test('a person stopping the mail judgement remains cancellation rather than a notification', async () => {
  const call = (async () => { throw new InferenceAbortedError() }) as RunInference['runUtility']
  await assert.rejects(() => judgeMailAutomationOutcome(call, {
    prompt: 'Read and leave it.', responseText: 'Done.', invocations: [],
  }), InferenceAbortedError)
})
