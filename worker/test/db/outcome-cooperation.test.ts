import { captureRunAuthorityOrigin } from '@nessie/db'
import { recordHandledChatIngress } from '../../test-harness/handled-chat-ingress.js'
import { createLivePersonDisplayResolver, createSystemAuthoredReply } from '@nessie/team-admin'
import { createUoaHumanAdmission } from '@nessie/runtime'
import assert from 'node:assert/strict'
import type { MockScenario } from '@nessie/mock-llm'
import { AgentCardSpecSchema, PERSON_MESSAGE_AUTHORSHIP, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

// Scripted model decisions exercise the real queue, tools, approval proof and
// durable returns. This is execution coverage, not a live-model quality claim.
runDatabaseTest('one approved outcome team returns through the original chat after nested work', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.', latencyMs: 0 }] })
  let admittedOffset: number | null = null
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: ({ messages, isMain }) => {
    if (!isMain) return scenario
    admittedOffset ??= messages.filter(message => message.role === 'assistant').length
    const unused = Array.from({ length: admittedOffset }, () => ({ text: 'Unused prior turn.', latencyMs: 0 }))
    return parseScenario({ ...scenario, turns: [...unused, ...scenario.turns] })
  } })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { readContextView } = await import('../../src/run/execute/context-state-store.js')
  const { receiptsForContextBlocks } = await import('../../src/run/execute/context-source-dependencies.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const { assertGenericWorkerParent } = await import('../../src/run/generic-worker-assignment.js')
  const { ensurePrivateAgentHome } = await import('@nessie/team-admin')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  pipeline.deps.humanAuthorityAdmission = createUoaHumanAdmission(prisma)
  pipeline.deps.personDisplays = createLivePersonDisplayResolver()
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'outcome-cooperation')
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: { name: 'Assistant', visibility: 'private' } })
    scope.channelId = await prisma.$transaction((tx) => ensurePrivateAgentHome(tx, {
      agentId: scope.agentId, label: 'Assistant', organizationId: scope.organizationId,
      ownerUserId: scope.userId, teamId: scope.teamId,
    }))
    const seeded = await seedRun(prisma, scope, 'Prosím dej dohromady tým a připrav stručný plán, dík.')
    await prisma.run.update({ where: { id: seeded.runId }, data: { triggerMessageId: seeded.messageId } })
    const answer = (text: string) => Array.from({ length: 10 }, () => ({ text, latencyMs: 0 }))
    const call = (toolName: string, args: Record<string, unknown>) => ({
      text: '', latencyMs: 0, toolCalls: [{ toolCallId: `${toolName}-${Date.now()}`, toolName, arguments: args }],
    })
    const execute = async (runId: string, turns: unknown[]) => {
      const requested = [...new Set(turns.flatMap((turn) => {
        const calls = (turn as { toolCalls?: Array<{ toolName: string }> }).toolCalls ?? []
        return calls.map((entry) => entry.toolName).filter((name) => name !== 'tool_catalog')
      }))]
      const catalogLoad = requested.length ? [call('tool_catalog', {
        action: 'load', operationIds: requested,
      })] : []
      // A durable continuation also carries admitted tool interactions, beyond
      // persisted chat replies. Align once to its actual first main request.
      admittedOffset = null
      scenario = parseScenario({ name: `outcome-${runId}`, turns: [...catalogLoad, ...turns] })
      const queued = await prisma.queueJob.findFirstOrThrow({
        where: { topic: 'run.execute', payload: { path: ['runId'], equals: runId } },
      })
      const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
      assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
      await executeRunJob(pipeline.deps, payload, { attempt: 1, maxAttempts: 3 })
      const completed = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
      assert.equal(completed.status, 'completed', `run ${runId} did not complete`)
    }
    const assignmentFrom = async (parentRunId: string, kind: string) => {
      await sweepAgentDelegations(prisma)
      const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId, kind } })
      assert(assignment.targetRunId, `Assignment ${kind} did not start: ${assignment.error ?? assignment.status}`)
      return { ...assignment, targetRunId: assignment.targetRunId }
    }
    const continuationOf = async (runId: string) => {
      await sweepAgentDelegations(prisma)
      return prisma.run.findFirstOrThrow({ where: { continuationOfRunId: runId } })
    }
    await pipeline.enqueueRun(seeded.payload)
    await execute(seeded.runId, [call('outcome_job_start', {
      title: 'Implementation plan', outcome: 'A concise implementation plan in this conversation.',
      lead: 'delivery_manager',
    }), ...answer('The Delivery Manager will prepare the arrangement.')])
    const job = await prisma.outcomeJob.findUniqueOrThrow({ where: { rootRunId: seeded.runId } })
    const managerDesign = await assignmentFrom(seeded.runId, 'lead')
    assert.equal(managerDesign.targetAgentId, job.leadAgentId)
    assert.equal((await assertGenericWorkerParent(prisma, managerDesign.targetRunId)).id, managerDesign.targetRunId)
    const parentContext = await readContextView(prisma, seeded.runId)
    assert(parentContext)
    assert(parentContext.sourceReceipts.some(receipt => receipt.versions.some(source => source.kind === 'knowledge_version')))
    const originalTask = parentContext.manifest.blocks.filter(block => block.kind === 'request')
    assert(originalTask.length > 0)
    const taskReceipts = receiptsForContextBlocks(parentContext, originalTask)
    assert(taskReceipts.some(receipt => receipt.versions.some(source => source.id === seeded.messageId)))
    assert(taskReceipts.every(receipt => receipt.versions.every(source => source.kind !== 'knowledge_version')),
      'the person’s original task must not inherit private core documents used by another prompt component')
    await execute(managerDesign.targetRunId, [call('outcome_job_design', {
      jobId: job.id, brief: 'Design a job-only librarian to verify the plan, with temporary workers if useful.',
    }), ...answer('Waiting for the proposed setup.')])
    const childContext = await readContextView(prisma, managerDesign.targetRunId)
    assert(childContext)
    for (const block of originalTask) {
      const inherited = childContext.manifest.blocks.find(candidate => candidate.id === block.id)
      assert(inherited)
      assert.deepEqual(inherited.messages, block.messages)
      assert.deepEqual(inherited.sources, block.sources, 'carried task keeps only its exact admitted lineage')
    }
    const designer = await assignmentFrom(managerDesign.targetRunId, 'design')
    const ordinaryBefore = await prisma.agent.count({ where: {
      organizationId: scope.organizationId, systemManaged: false, parentAgentId: null,
    } })
    await execute(designer.targetRunId, [call('outcome_job_discover', { jobId: job.id }),
      call('outcome_job_propose', {
        jobId: job.id,
        scope: { resourceRefs: [], allowedActions: ['Read the supplied brief and return a plan.', 'clients_message_prepare'],
          audience: { kind: 'private' }, destination: { kind: 'external', ref: 'clients_outbox', audience: 'team' } },
        budget: { currency: 'USD', maxTokens: 1000000, maxToolCalls: 100 },
        proposedAgents: [{ key: 'librarian', name: 'Plan librarian', role: 'researcher',
          instructions: 'Check implementation constraints and return evidence. Use temporary workers when useful.',
          toolIds: [] }],
        members: [{ coordinatorAgentId: job.leadAgentId, proposedAgentKey: 'librarian',
          purpose: 'Verify constraints and return findings.', lifetime: 'job_only' }],
        deliverables: ['A concise implementation plan in the original conversation.'],
      }), ...answer('The immutable proposed revision is ready for the originating conversation.')])
    assert.equal(await prisma.agent.count({ where: {
      organizationId: scope.organizationId, systemManaged: false, parentAgentId: null,
    } }), ordinaryBefore, 'planning must not create ordinary agents before consent')
    const revision = await prisma.outcomeJobSetupRevision.findFirstOrThrow({ where: { outcomeJobId: job.id } })
    const managerProposalReturn = await continuationOf(managerDesign.targetRunId)
    await execute(managerProposalReturn.id, answer(`Present setup revision ${revision.id} for job ${job.id}.`))
    const frontProposalReturn = await continuationOf(seeded.runId)
    await execute(frontProposalReturn.id, [call('outcome_job_present', { jobId: job.id, revisionId: revision.id }),
      ...answer('Please review the proposed team and its budget.')])
    const presentation = await prisma.toolCall.findFirst({ where: {
      runId: frontProposalReturn.id, toolName: 'outcome_job_present',
    }, orderBy: { startedAt: 'desc' } })
    assert.equal(presentation?.success, true,
      `setup presentation failed: ${presentation?.outputPreview ?? 'no tool call recorded'}`)
    const currentRevision = await prisma.outcomeJobSetupRevision.findUniqueOrThrow({ where: { id: revision.id } })
    assert(currentRevision.approvalCardId)
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: currentRevision.approvalCardId } })
    assert.equal(card.threadId, seeded.threadId)
    assert.match(JSON.stringify(card.spec), /Everyone on this team can read the Outbox drafts/u)
    assert(AgentCardSpecSchema.parse(card.spec).blocks.some((block) => block.type === 'diagram'),
      'initial review must include the team thumbnail')

    // The HTTP card-response suite covers the press and its race. Seed its
    // persisted response here; the executor must consume that exact proof.
    const { message: acceptance } = await prisma.$transaction(tx => createSystemAuthoredReply(tx, {
      authorId: scope.userId, followedByUserIds: [scope.userId],
      metadata: { agentCardResponse: { schemaVersion: 1, actionKey: 'accept', cardId: card.id } },
      threadId: seeded.threadId, rootMessageId: card.messageId,
      role: 'user', userId: scope.userId, content: 'Ano, takhle je to dobrý, pusť se do toho.',
    }))
    await prisma.agentCard.update({ where: { id: card.id }, data: {
      status: 'resolved', resolvedActionKey: 'accept', resolvedAt: new Date(),
      resolvedByUserId: scope.userId, responseMessageId: acceptance.id,
    } })
    const approvalRun = await prisma.run.create({ data: {
      agentId: scope.agentId, threadId: seeded.threadId, triggerMessageId: acceptance.id,
    } })
    const approvalTask = await prisma.task.create({ data: {
      agentId: scope.agentId, organizationId: scope.organizationId, projectId: scope.projectId,
      runId: approvalRun.id, title: 'Apply the accepted outcome setup',
    } })
    const approvalPayload = RunExecuteJobPayloadSchema.parse({
      ...seeded.payload, messageId: acceptance.id, runId: approvalRun.id, taskId: approvalTask.id,
      actorContext: { ...seeded.payload.actorContext, actionContext: {
        ...seeded.payload.actorContext.actionContext, taskId: approvalTask.id,
      } },
    })
    await prisma.$transaction(async tx => {
      await recordHandledChatIngress(tx, approvalPayload, scope.channelId, acceptance.content)
      await captureRunAuthorityOrigin(tx, approvalRun.id, approvalPayload.actorContext)
    })
    await pipeline.enqueueRun(approvalPayload)
    await execute(approvalRun.id, answer('The agreed team is starting.'))
    const approved = await prisma.toolCall.findFirst({ where: { runId: approvalRun.id,
      toolName: 'outcome_job_approve' }, orderBy: { startedAt: 'desc' } })
    assert.equal(approved?.success, true, `approval execution failed: ${approved?.outputPreview ?? 'no call'}`)
    const member = await prisma.outcomeJobSpecialist.findFirstOrThrow({ where: { outcomeJobId: job.id } })
    assert.equal(member.lifetime, 'job_only')
    assert.equal(await prisma.agentSpecialist.count({ where: { organizationId: scope.organizationId } }), 0,
      'job-only setup must leave saved rosters unchanged')
    const managerWork = await assignmentFrom(approvalRun.id, 'lead')
    await execute(managerWork.targetRunId, [call('agent_specialist_delegate', {
      agentId: member.specialistAgentId, brief: 'Verify the constraints and return a concise plan.',
    }), ...answer('Waiting for the librarian.')])
    const specialist = await assignmentFrom(managerWork.targetRunId, 'specialist')
    const { delegatedDraftRequester } = await import('../../src/run/delegation/chat-requester.js')
    const proof = async (toolName: string, runId = specialist.targetRunId) => {
      const queued = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['runId'], equals: runId } } })
      const child = RunExecuteJobPayloadSchema.parse(queued.payload)
      return delegatedDraftRequester(prisma, child.actorContext, {
        organizationId: scope.organizationId, teamId: scope.teamId, agentId: child.agentId,
        runId, rootRunId: approvalRun.id, toolName,
      })
    }
    assert.equal((await proof('clients_message_prepare'))?.userId, scope.userId)
    assert.equal(await proof('clients_message_revise'), null, 'only the accepted action is available')
    // Older cards named the private job and a destination, but never disclosed the draft audience.
    const legacy = structuredClone(revision.proposal) as { scope: { destination: { audience?: string } } }
    delete legacy.scope.destination.audience
    await prisma.outcomeJobSetupRevision.update({ where: { id: revision.id }, data: { proposal: legacy } })
    assert.equal(await proof('clients_message_prepare'), null, 'the owner must approve team visibility explicitly')
    await prisma.outcomeJobSetupRevision.update({ where: { id: revision.id }, data: { proposal: revision.proposal! } })
    const oldActions = structuredClone(card.preparedActions) as { accept: { arguments: { outboxAudience?: string } } }
    assert.equal(oldActions.accept.arguments.outboxAudience, 'team')
    delete oldActions.accept.arguments.outboxAudience
    await prisma.agentCard.update({ where: { id: card.id }, data: { preparedActions: oldActions } })
    assert.equal(await proof('clients_message_prepare'), null, 'an older presenter omitted the audience')
    await prisma.agentCard.update({ where: { id: card.id }, data: { preparedActions: card.preparedActions! } })
    // A typed acceptance uses the person's composer message as the card response.
    await prisma.message.update({ where: { id: acceptance.id },
      data: { metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } } })
    const { readOwnTurnMessages } = await import('../../src/run/pa-tools/own-chat-turn.js')
    assert(await readOwnTurnMessages(prisma, { id: approvalRun.id, threadId: seeded.threadId, messageId: acceptance.id },
      scope.agentId, scope.userId))
    assert.equal(await proof('clients_message_revise'), null, 'typing the answer cannot expand the approved scope')
    assert.equal((await proof('clients_message_prepare'))?.userId, scope.userId)
    await prisma.message.update({ where: { id: acceptance.id }, data: { metadata: acceptance.metadata! } })
    await prisma.message.update({ where: { id: acceptance.id }, data: { deletedAt: new Date() } })
    assert.equal(await proof('clients_message_prepare'), null, 'a withdrawn response cannot release a draft')
    await prisma.message.update({ where: { id: acceptance.id }, data: { deletedAt: null } })
    assert.equal((await assertGenericWorkerParent(prisma, specialist.targetRunId)).id, specialist.targetRunId)
    await execute(specialist.targetRunId, [call('spawn_subtask', {
      role: 'researcher', task: 'Independently verify access preservation and durable queue reuse.',
    }), ...answer('Waiting for the independent check.')])
    const temporary = await assignmentFrom(specialist.targetRunId, 'temporary')
    await execute(temporary.targetRunId, answer('Verified: preserve current access and use the durable queue.'))
    const specialistReturn = await continuationOf(specialist.targetRunId)
    assert.equal((await proof('clients_message_prepare', specialistReturn.id))?.userId, scope.userId,
      'a returning specialist uses its own assignment even when the worker returns on the same run')
    assert.equal(await proof('clients_message_revise', specialistReturn.id), null)
    await execute(specialistReturn.id, answer('The implementation must preserve access and reuse the durable queue.'))
    const managerReturn = await continuationOf(managerWork.targetRunId)
    assert.equal(await proof('clients_message_prepare', managerReturn.id), null,
      'a returning lead cannot borrow the specialist’s approved scope')
    await execute(managerReturn.id, [call('outcome_job_finish', { jobId: job.id }),
      ...answer('Verified plan: preserve access, reuse the durable queue, and test the complete return path.')])
    const frontDelivery = await continuationOf(approvalRun.id)
    const delivered = 'Plan delivered: preserve access, reuse the durable queue, and verify automatic returns.'
    await execute(frontDelivery.id, answer(delivered))
    await sweepAgentDelegations(prisma)
    assert.equal((await prisma.outcomeJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'completed')
    assert(await prisma.message.findFirst({ where: {
      threadId: seeded.threadId, agentId: scope.agentId, role: 'assistant', content: delivered,
    } }), 'finishing must not discard the manager’s authorized historical result')
    const assignments = await prisma.agentDelegation.findMany({ where: { outcomeJobId: job.id } })
    assert.equal(assignments.length, 5)
    assert(assignments.every((entry) => entry.status === 'completed' && entry.deliveredAt !== null))
    const runs = await prisma.run.findMany({ where: { outcomeJobId: job.id } })
    assert(runs.some((run) => run.id === approvalRun.id), 'approval must retain the durable job across root runs')
    assert(runs.some((run) => run.id === temporary.targetRunId), 'temporary workers must retain the same job')
    assert.equal(await prisma.outcomeJobSetupRevision.count({ where: { outcomeJobId: job.id } }), 1)
    assert.equal(await prisma.agentCard.count({ where: {
      threadId: seeded.threadId, preparedActions: { path: ['accept', 'tool'], equals: 'outcome_job_approve' },
    } }), 1, 'routine delegation must not request another team approval')
  } finally {
    const runs = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } } })
    await cleanupScope(prisma, pipeline.pool, scope, runs.map((run) => run.id))
    await pipeline.stop()
    await server.close()
  }
})
