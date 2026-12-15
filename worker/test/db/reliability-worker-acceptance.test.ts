import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MockScenario } from '@nessie/mock-llm'
import type { ProviderMessage } from '@nessie/runtime'
import type { Prisma } from '@prisma/client'
import { GenericWorkerAssignmentSchema, GenericWorkerResultSchema, RunExecuteJobPayloadSchema,
  emptyNewsletterDocument } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// SCRIPTED execution acceptance: model choices and the completion decision are
// fixed. Real validation, tools, authority, handoff, review and persistence run.
// This does not measure natural-language understanding or real-model quality.
runDatabaseTest('SCRIPTED: filtered prerequisite survives a bounded worker and reviewed durable answer', async () => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'nessie-reliability-worker-'))
  process.env['NESSIE_STORAGE_LOCAL_PATH'] = storageRoot
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.', latencyMs: 0 }] })
  let runId = ''
  let offset: number | null = null
  const requests: Array<{ runId: string; isMain: boolean; messages: readonly ProviderMessage[] }> = []
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    requests.push({ runId, isMain, messages: structuredClone(messages) })
    if (!isMain) return scenario
    // Continuations carry admitted exchanges as well as persisted replies.
    // Align to the actual first main request instead of discarding its prefix.
    offset ??= messages.filter(message => message.role === 'assistant').length
    return parseScenario({ ...scenario, turns: [
      ...Array.from({ length: offset }, () => ({ text: 'Unused inherited turn.', latencyMs: 0 })),
      ...scenario.turns,
    ] })
  } })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const { readContextView } = await import('../../src/run/execute/context-state-store.js')
  const { ensurePrivateAgentHome } = await import('@nessie/team-admin')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'reliability-worker-acceptance')
  const call = (toolName: string, args: Record<string, unknown>) => ({ text: '', latencyMs: 0,
    toolCalls: [{ toolCallId: randomUUID(), toolName, arguments: args }],
    usage: { inputTokens: 100, outputTokens: 20 } })
  const load = (...operationIds: string[]) => call('tool_catalog', { action: 'load', operationIds })
  const answer = (text: string) => ({ text, latencyMs: 0, usage: { inputTokens: 100, outputTokens: 20 } })
  const execute = async (id: string, turns: unknown[]) => {
    runId = id
    offset = null
    scenario = parseScenario({ name: `SCRIPTED-reliability-${id}`, turns })
    const queued = await prisma.queueJob.findFirstOrThrow({ where: {
      topic: 'run.execute', payload: { path: ['runId'], equals: id },
    } })
    const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
    assert.equal(payload.actorContext.tenant.teamId, scope.teamId)
    await executeRunJob(pipeline.deps, payload, { attempt: 1, maxAttempts: 3 })
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id } })).status, 'completed')
    return payload
  }
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: { visibility: 'private' } })
    scope.channelId = await prisma.$transaction(tx => ensurePrivateAgentHome(tx, {
      agentId: scope.agentId, label: 'Fixture assistant', organizationId: scope.organizationId,
      ownerUserId: scope.userId, teamId: scope.teamId,
    }))
    const otherProject = await prisma.project.create({ data: {
      organizationId: scope.organizationId, name: 'Other team fixture',
    } })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other team' } })
    // Even membership in both teams does not widen this run's selected team.
    await prisma.teamMember.create({ data: { role: 'owner', teamId: otherTeam.id, userId: scope.userId } })
    const campaign = (name: string, subject: string, status: string, teamId = scope.teamId) =>
      prisma.newsletterCampaign.create({ data: { name, subject, status, teamId,
        organizationId: scope.organizationId,
        content: emptyNewsletterDocument() as unknown as Prisma.InputJsonValue } })
    const draft = await campaign('Říjnový koncept Ω-17', 'Ověřený předmět 00:Č:0042', 'draft')
    const sent = await campaign('Already sent distractor', 'Ignore sent subject', 'sent')
    const foreign = await campaign('PRIVATE OTHER TEAM DRAFT', 'PRIVATE OTHER TEAM SUBJECT', 'draft', otherTeam.id)
    const campaignsBefore = await prisma.newsletterCampaign.findMany({
      where: { organizationId: scope.organizationId }, orderBy: { id: 'asc' },
    })
    const original = 'Hele jen koncepty newsletterů v tomhle týmu. Nejdřív přečti přesný koncept, '
      + 'pak jeden pomocník ověří předmět a co chybí. Vrať výsledek s ID. Nic neupravuj ani neposílej, dík.'
    const seeded = await seedRun(prisma, scope, original)
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const task = `Read only campaignId=${draft.id}; keep the verified prerequisite subject `
      + `${JSON.stringify(draft.subject)} and contentRevision=0. Return the exact subject and missing setup; `
      + 'do not edit, send, schedule, create campaigns or start another helper.'
    await pipeline.enqueueRun(seeded.payload)
    await execute(seeded.runId, [
      load('newsletter_campaign_list', 'newsletter_campaign_read', 'spawn_subtask'),
      call('newsletter_campaign_list', { status: 'drfat', limit: 10 }),
      call('newsletter_campaign_list', { status: 'draft', limit: 10 }),
      call('newsletter_campaign_read', { campaignId: foreign.id }),
      call('newsletter_campaign_read', { campaignId: draft.id }),
      call('spawn_subtask', { task, capabilityIds: ['newsletter'],
        expectedOutput: 'Verified campaign id, exact subject, content revision and missing setup; no writes.' }),
      answer('Waiting for the admitted verification worker.'),
    ])
    const calls = await prisma.toolCall.findMany({ where: { runId: seeded.runId } })
    const filtered = calls.filter(row => row.toolName === 'newsletter_campaign_list' && row.success)
    assert.equal(filtered.length, 1)
    assert.deepEqual(JSON.parse(filtered[0]!.inputSummary), { status: 'draft', limit: 10 },
      'the exact filter reaches the actual handler')
    assert(filtered[0]!.outputPreview?.includes(`campaignId=${draft.id}`))
    assert(!filtered[0]!.outputPreview?.includes(sent.id), 'a sent campaign is absent from the draft read')
    assert(!filtered[0]!.outputPreview?.includes(foreign.id), 'another team is absent despite owner membership')
    assert(calls.some(row => row.toolName === 'newsletter_campaign_list' && row.success === false),
      'a malformed status fails real argument validation instead of becoming an unfiltered read')
    const refused = calls.find(row => row.toolName === 'newsletter_campaign_read' && row.success === false)
    assert(refused, 'an explicit other-team id is refused by the real read handler')
    assert(!refused.outputPreview?.includes(foreign.subject))
    const prerequisite = calls.find(row => row.toolName === 'newsletter_campaign_read' && row.success)
    assert(prerequisite?.outputPreview?.includes(draft.subject))
    assert(prerequisite.outputPreview.includes('contentRevision=0'))
    const parentView = await readContextView(prisma, seeded.runId)
    assert(parentView)
    assert(parentView.manifest.blocks.some(block => block.kind === 'request'
      && JSON.stringify(block.messages).includes(original)), 'the exact original request remains durable')
    assert(parentView.manifest.blocks.flatMap(block => block.messages)
      .some(message => message.content?.includes(prerequisite.outputPreview!)),
      'the successful prerequisite remains in the durable working context')

    await sweepAgentDelegations(prisma)
    const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: seeded.runId } })
    assert(assignment.targetRunId)
    const admitted = GenericWorkerAssignmentSchema.parse(assignment.workerAssignment)
    assert.equal(admitted.task, task)
    assert.deepEqual(admitted.capabilityIds, ['newsletter'])
    assert.equal(assignment.rootRunId, seeded.runId)
    assert.equal(assignment.depth, 1)
    const workerRunId = assignment.targetRunId
    const summary = `campaignId=${draft.id}; subject=${draft.subject}; contentRevision=0; `
      + 'missing a contact list, a mailbox/from name, and email content. No changes made.'
    await execute(workerRunId, [
      call('tool_catalog', { action: 'list' }),
      load('newsletter_campaign_read', 'worker_report'),
      call('newsletter_campaign_read', { campaignId: draft.id }),
      call('worker_report', { version: 1, state: 'complete', summary,
        evidence: [{ kind: 'run', id: workerRunId }] }),
      answer(summary),
    ])
    const childCalls = await prisma.toolCall.findMany({ where: { runId: workerRunId } })
    const childRead = childCalls.find(row => row.toolName === 'newsletter_campaign_read')
    assert(childRead)
    assert.equal(childRead.success, true, 'the admitted worker actually reads the fixture')
    assert.deepEqual(JSON.parse(childRead.inputSummary), { campaignId: draft.id })
    assert(childRead.outputPreview?.includes(draft.subject))
    assert(childRead.outputPreview.includes(
      'It still needs a contact list, a mailbox to send from and a from name, an email.'),
    'the final missing-setup claims have independent observed tool evidence')
    const directory = childCalls.filter(row => row.toolName === 'tool_catalog')
      .map(row => JSON.parse(row.outputPreview ?? '{}') as { capabilities?: Array<{ id: string }> })
      .find(row => row.capabilities)
    assert(directory?.capabilities)
    assert(directory.capabilities.some(entry => entry.id === 'newsletter'))
    const permitted = ['newsletter', 'agents', 'conversation', 'working-context']
    assert(directory.capabilities.every(entry => permitted.includes(entry.id)),
      'the worker discovery projection remains bounded to the admitted capability and intrinsic tools')
    const childFirst = requests.find(request => request.runId === workerRunId && request.isMain)
    assert(childFirst)
    assert(childFirst.messages.some(message => message.content?.includes(task)),
      'the child receives the exact verified prerequisite')
    const completedWorker = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    const receipt = GenericWorkerResultSchema.strip().parse(completedWorker.workerResult)
    assert.equal(receipt.state, 'complete')
    assert.equal(receipt.summary, summary)
    assert.deepEqual(receipt.evidence, [{ kind: 'run', id: workerRunId }])

    await sweepAgentDelegations(prisma)
    const returned = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: seeded.runId } })
    const final = `${draft.name}: předmět „${draft.subject}“. Chybí seznam příjemců, schránka/jméno odesílatele `
      + `a obsah e-mailu. Nic se nezměnilo ani neodeslalo. campaignId=${draft.id}; ověřovací běh=${workerRunId}.`
    const returnedPayload = await execute(returned.id, [answer(final)])
    const parentFirst = requests.find(request => request.runId === returned.id && request.isMain)
    assert(parentFirst)
    const returnedInput = JSON.stringify(parentFirst.messages)
    assert(returnedInput.includes(summary), 'the parent receives the completed durable worker result')
    assert(returnedInput.includes(workerRunId), 'the final answer can cite the actual completed worker')
    assert(returnedInput.includes(original), 'the originating request survives automatic fan-in')
    const review = requests.find(request => request.runId === returned.id && !request.isMain
      && request.messages[0]?.content?.startsWith('[nessie.follow_up_review.v1]\n'))
    assert(review, 'the accepted final answer passes through the actual completion reviewer')
    const reviewed = review.messages.filter(message => message.role === 'user').flatMap(message => {
      try { return [JSON.parse(message.content ?? '') as { proposedFinalAnswer?: string }] }
      catch { return [] }
    }).find(value => value.proposedFinalAnswer !== undefined)
    assert.equal(reviewed?.proposedFinalAnswer, final)
    assert(JSON.stringify(review.messages).includes(summary), 'review sees observed worker evidence')
    const replies = await prisma.message.findMany({ where: {
      threadId: seeded.threadId, agentId: scope.agentId, role: 'assistant',
    } })
    assert.deepEqual(replies.map(reply => reply.content), [final], 'one terminal answer reaches the original chat')
    assert.equal(await prisma.message.count({ where: { agentId: assignment.targetAgentId, role: 'assistant' } }), 0)
    const delivered = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    assert.equal(delivered.status, 'completed')
    assert(delivered.deliveredAt)
    assert.equal(await prisma.agentDelegation.count({ where: { rootRunId: seeded.runId } }), 1)
    assert.deepEqual(await prisma.newsletterCampaign.findMany({
      where: { organizationId: scope.organizationId }, orderBy: { id: 'asc' },
    }), campaignsBefore, 'all campaign fields, including the distractors, remain unchanged')
    assert.equal(await prisma.agentTrigger.count({ where: { agent: { organizationId: scope.organizationId } } }), 0)
    assert.equal(await prisma.newsletterRecipient.count({ where: { organizationId: scope.organizationId } }), 0)
    assert.equal(await prisma.queueJob.count({ where: { topic: 'newsletter.send',
      payload: { path: ['campaignId'], equals: draft.id } } }), 0)

    const requestCount = requests.length
    const familyIds = [seeded.runId, workerRunId, returned.id]
    const toolCount = await prisma.toolCall.count({ where: { runId: { in: familyIds } } })
    await executeRunJob(pipeline.deps, returnedPayload, { attempt: 2, maxAttempts: 3 })
    await sweepAgentDelegations(prisma)
    assert.equal(requests.length, requestCount, 'terminal redelivery makes no new provider request')
    assert.equal(await prisma.toolCall.count({ where: { runId: { in: familyIds } } }), toolCount)
    assert.equal(await prisma.run.count({ where: { continuationOfRunId: seeded.runId } }), 1)
    assert.equal(await prisma.message.count({ where: {
      threadId: seeded.threadId, agentId: scope.agentId, role: 'assistant',
    } }), 1, 'reconciliation and queue replay cannot duplicate the terminal reply')
  } finally {
    const runs = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } },
      select: { id: true } })
    await cleanupScope(prisma, pipeline.pool, scope, runs.map(run => run.id))
    await pipeline.stop()
    await server.close()
    await rm(storageRoot, { recursive: true, force: true })
  }
})
