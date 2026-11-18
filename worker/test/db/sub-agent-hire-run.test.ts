import { createUoaHumanAdmission } from '@nessie/runtime'
import assert from 'node:assert/strict'
import type { MockScenario } from '@nessie/mock-llm'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

// Import worker code only after the deterministic provider URL is installed.
process.env['NESSIE_MODEL_PROVIDER'] = 'openai'
process.env['NESSIE_MODEL_API_KEY'] = 'mock-token'
process.env['OPENAI_API_KEY'] = 'mock-token'
process.env['NESSIE_DB_URL'] = process.env['DATABASE_URL'] ?? ''

/**
 * The whole path a person takes in chat (docs/standards/specialist-teams.md →
 * "Ready-made sub-agents"), through the real executor against scripted
 * inference: asked to use a cheaper helper, an agent adds the ready-made
 * researcher to its own roster; asked a question, it hands the question over,
 * the researcher answers in its own conversation, and the agent answers the
 * person from what came back.
 */
runDatabaseTest('an agent adds a ready-made researcher at a person\'s request and answers from its findings', async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let scenario: MockScenario = parseScenario({ name: 'idle', turns: [{ text: 'Ready.', latencyMs: 0 }] })
  const server = await createMockLlmServer({ scenario, mainScenarioResolver: () => scenario })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const { cleanupScope, seedRun, seedScope, startMockPipeline } = await import('../../test-harness/pipeline.js')
  const { executeRunJob } = await import('../../src/run/execute.js')
  const { sweepAgentDelegations } = await import('../../src/run/delegation/reconcile.js')
  const { ensurePrivateAgentHome } = await import('@nessie/team-admin')
  const pipeline = await startMockPipeline({ workers: 0 })
  const { prisma } = pipeline
  pipeline.deps.humanAuthorityAdmission = createUoaHumanAdmission(prisma)
  await assertGlobalQueuesQuiet(prisma)
  const scope = await seedScope(prisma, 'sub-agent-hire-run')
  const warn = console.warn
  // No image route on this deployment, so the new agent has no portrait; the reason is logged.
  console.warn = () => undefined
  try {
    await prisma.agent.update({ where: { id: scope.agentId }, data: { name: 'CTO', visibility: 'private' } })
    scope.channelId = await prisma.$transaction((tx) => ensurePrivateAgentHome(tx, {
      agentId: scope.agentId, label: 'CTO', organizationId: scope.organizationId,
      ownerUserId: scope.userId, teamId: scope.teamId,
    }))
    const execute = async (runId: string, turns: unknown[]) => {
      scenario = parseScenario({ name: `sub-agent-${runId}`, turns })
      const job = await prisma.queueJob.findFirstOrThrow({
        where: { topic: 'run.execute', payload: { path: ['runId'], equals: runId } },
      })
      await executeRunJob(pipeline.deps, RunExecuteJobPayloadSchema.parse(job.payload), { attempt: 1, maxAttempts: 3 })
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status, 'completed')
    }
    const answer = (text: string) => Array.from({ length: 10 }, () => ({ text, latencyMs: 0 }))
    const load = (operationId: string) => ({ text: '', latencyMs: 0, toolCalls: [{
      toolCallId: `load-${operationId}`, toolName: 'tool_catalog',
      arguments: { action: 'load', operationIds: [operationId] },
    }] })
    const call = (toolName: string, args: Record<string, unknown>) => ({ text: '', latencyMs: 0, toolCalls: [{
      toolCallId: `call-${toolName}`, toolName, arguments: args,
    }] })

    // The person asks for a cheaper helper; the agent adds one to its own roster.
    const asked = await seedRun(prisma, scope, 'Use a cheap sub-agent for looking things up from now on.')
    await prisma.run.update({ where: { id: asked.runId }, data: { triggerMessageId: asked.messageId } })
    await pipeline.enqueueRun(asked.payload)
    await execute(asked.runId, [
      load('agent_specialist_hire'), call('agent_specialist_hire', { template: 'researcher' }),
      ...answer('I have added a Researcher to my team for looking things up.'),
    ])
    const researcher = await prisma.agent.findFirstOrThrow({
      where: { organizationId: scope.organizationId, subAgentTemplate: 'researcher' },
    })
    assert.deepEqual({ owner: researcher.ownerUserId, parent: researcher.parentAgentId, visibility: researcher.visibility },
      { owner: scope.userId, parent: null, visibility: 'private' })
    const relationship = await prisma.agentSpecialist.findFirstOrThrow({
      where: { coordinatorAgentId: scope.agentId, specialistAgentId: researcher.id },
    })
    assert.equal(relationship.enabled, true)

    // A question on a later turn: handed to the researcher, answered from what it found.
    const question = await seedRun(prisma, scope, 'When did the Eiffel Tower open to the public?')
    await prisma.run.update({ where: { id: question.runId }, data: { triggerMessageId: question.messageId } })
    await pipeline.enqueueRun(question.payload)
    await execute(question.runId, [
      load('agent_specialist_delegate'),
      call('agent_specialist_delegate', {
        agentId: researcher.id, brief: 'Find the date the Eiffel Tower opened to the public, with a source.',
      }),
      { text: 'Waiting for the researcher.', latencyMs: 0 },
    ])
    await sweepAgentDelegations(prisma)
    const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: question.runId } })
    assert.equal(assignment.targetAgentId, researcher.id)
    assert(assignment.targetRunId)
    const findings = 'It opened to the public on 6 May 1889 (toureiffel.paris). Looking further is unlikely to add anything.'
    await execute(assignment.targetRunId, answer(findings))
    await sweepAgentDelegations(prisma)
    const settled = await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })
    assert.deepEqual({ result: settled.resultText, status: settled.status }, { result: findings, status: 'completed' })

    const back = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: question.runId } })
    const finalAnswer = 'The Eiffel Tower opened to the public on 6 May 1889.'
    await execute(back.id, answer(finalAnswer))
    await sweepAgentDelegations(prisma)
    const replies = await prisma.message.findMany({
      where: { agentId: scope.agentId, role: 'assistant', threadId: question.threadId },
    })
    assert.deepEqual(replies.map((reply) => reply.content), [finalAnswer], 'the person hears from the agent they asked, once')
    // The researcher worked in a conversation of its own and said nothing to the person.
    const researcherRun = await prisma.run.findUniqueOrThrow({
      where: { id: assignment.targetRunId }, include: { thread: true },
    })
    assert.notEqual(researcherRun.thread.channelId, scope.channelId)
    assert.equal(await prisma.message.count({ where: { agentId: researcher.id, threadId: question.threadId } }), 0)
    assert.notEqual((await prisma.agentDelegation.findUniqueOrThrow({ where: { id: assignment.id } })).deliveredAt, null)

    // A team is inherited. A manager takes the CTO on, and the CTO still runs
    // its own researcher for the work handed down to it.
    const manager = await prisma.agent.create({ data: {
      name: 'Operations lead', organizationId: scope.organizationId, ownerUserId: scope.userId,
      projectId: scope.projectId, role: 'runs operations', teamId: scope.teamId, visibility: 'private',
    } })
    const managerHome = await prisma.$transaction((tx) => ensurePrivateAgentHome(tx, {
      agentId: manager.id, label: 'Operations lead', organizationId: scope.organizationId,
      ownerUserId: scope.userId, teamId: scope.teamId,
    }))
    const management = { ...scope, agentId: manager.id, channelId: managerHome }
    const joining = await seedRun(prisma, management, 'Take the CTO onto your team for engineering questions.')
    await prisma.run.update({ where: { id: joining.runId }, data: { triggerMessageId: joining.messageId } })
    await pipeline.enqueueRun(joining.payload)
    await execute(joining.runId, [
      load('agent_specialist_hire'),
      call('agent_specialist_hire', { agentId: scope.agentId, purpose: 'Hand it engineering questions.' }),
      ...answer('The CTO is on my team now.'),
    ])
    assert.equal(await prisma.agentSpecialist.count({
      where: { coordinatorAgentId: manager.id, enabled: true, specialistAgentId: scope.agentId },
    }), 1)
    // Nothing below the CTO changed.
    assert.equal(await prisma.agentSpecialist.count({
      where: { coordinatorAgentId: scope.agentId, specialistAgentId: researcher.id },
    }), 1)

    const handedDown = await seedRun(prisma, management, 'How tall is the Eiffel Tower?')
    await prisma.run.update({ where: { id: handedDown.runId }, data: { triggerMessageId: handedDown.messageId } })
    await pipeline.enqueueRun(handedDown.payload)
    await execute(handedDown.runId, [
      load('agent_specialist_delegate'),
      call('agent_specialist_delegate', { agentId: scope.agentId, brief: 'Find the height of the Eiffel Tower.' }),
      { text: 'Waiting for engineering.', latencyMs: 0 },
    ])
    await sweepAgentDelegations(prisma)
    const toCto = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: handedDown.runId } })
    assert(toCto.targetRunId)
    // Nobody is on this turn, and the CTO still hands the question to its own sub-agent.
    await execute(toCto.targetRunId, [
      load('agent_specialist_delegate'),
      call('agent_specialist_delegate', { agentId: researcher.id, brief: 'Find the height of the Eiffel Tower.' }),
      { text: 'Waiting for the researcher.', latencyMs: 0 },
    ])
    await sweepAgentDelegations(prisma)
    const toResearcher = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: toCto.targetRunId } })
    assert.deepEqual({ depth: toResearcher.depth, root: toResearcher.rootRunId, target: toResearcher.targetAgentId },
      { depth: 2, root: handedDown.runId, target: researcher.id })
    assert(toResearcher.targetRunId)
    await execute(toResearcher.targetRunId, answer('330 metres to its tip (toureiffel.paris).'))
    await sweepAgentDelegations(prisma)
    const ctoBack = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: toCto.targetRunId } })
    await execute(ctoBack.id, answer('The tower is 330 metres tall, per its operator.'))
    await sweepAgentDelegations(prisma)
    const managerBack = await prisma.run.findFirstOrThrow({ where: { continuationOfRunId: handedDown.runId } })
    const managerAnswer = 'Engineering says the Eiffel Tower is 330 metres tall.'
    await execute(managerBack.id, answer(managerAnswer))
    await sweepAgentDelegations(prisma)
    const managerReplies = await prisma.message.findMany({
      where: { agentId: manager.id, role: 'assistant', threadId: handedDown.threadId },
    })
    assert.deepEqual(managerReplies.map((reply) => reply.content), [managerAnswer])
    assert.equal(await prisma.agentDelegation.count({
      where: { deliveredAt: { not: null }, rootRunId: handedDown.runId, status: 'completed' },
    }), 2, 'both levels returned upward once')
  } finally {
    console.warn = warn
    const allRuns = await prisma.run.findMany({ where: { agent: { organizationId: scope.organizationId } } })
    await cleanupScope(prisma, pipeline.pool, scope, allRuns.map((run) => run.id))
    await pipeline.stop()
    await server.close()
  }
})
