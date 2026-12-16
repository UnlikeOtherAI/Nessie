import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { ensureExecutorLogicalTools, resolveExecutorAvailabilityCandidates } from '@nessie/executor-manage'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { PERSON_MESSAGE_AUTHORSHIP, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { LOCAL_APPS, localAppsDescriptor } from '../../../packages/executor-manage/test/lease-fixture.js'
import { launchExecutorRun } from '../../../api/src/services/executor-run-launch.js'
import { createThreadMessage } from '../../../api/src/services/message-create.js'
import { prepareRunExecutorToolset } from '../../src/run/execute/run-setup-executor.js'
import { projectOperatorRunInputOfJob, resolveRunProjectOperatorToolIds } from '../../src/run/project-operator-admission.js'
import { assertProjectOperatorCall } from '../../src/run/pa-tools/project-operator.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('only the owner’s typed reply to a Local apps launch has both repository setup and project authority', async t => {
  const db = new PrismaClient()
  const world = await seedProjectOperatorWorld(db)
  const { organizationId, teamId, projectId, engId: channelId, ctoId: agentId, ownerId: userId } = world
  const executorId = randomUUID()
  t.after(async () => {
    await db.queueJob.deleteMany({ where: { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId } } })
    await db.task.deleteMany({ where: { organizationId } })
    await db.run.deleteMany({ where: { agentId } })
    await db.executorConversationLease.deleteMany({ where: { organizationId } })
    await db.executorAvailabilityCandidate.deleteMany({ where: { executorId } })
    await db.executor.deleteMany({ where: { id: executorId } })
    await world.cleanup()
    await db.$disconnect()
  })
  const tools = await ensureExecutorLogicalTools(db, organizationId)
  const toolPolicy = { project_operator: true, ...Object.fromEntries(LOCAL_APPS.map(key => [tools.get(key)!, true])) }
  await db.agent.update({ where: { id: agentId }, data: { toolPolicy } })
  await db.executor.create({ data: { id: executorId, organizationId, pairingTeamId: teamId, pairingOwnerUserId: userId,
    projectId, label: 'Owner Computer', scopeKind: 'project', status: 'online', lastSeenAt: new Date(),
    profiles: ['workspace_sandbox'] } })
  const descriptor = localAppsDescriptor(1, LOCAL_APPS, { mcpServers: ['nessie-repository'] })
  await db.executorCapabilityRevision.create({ data: { executorId, revision: 1, descriptor,
    signature: 'test revision', localPolicyDigest: descriptor.localPolicyDigest, reviewStatus: 'active', reviewedByUserId: userId } })
  await db.executorAgentOperationGrant.createMany({ data: LOCAL_APPS.map(operationKey => ({
    agentId, authorizationRevision: 1, executorId, operationKey, state: 'allowed', updatedByUserId: userId,
  })) })
  const ordinary = await operatorContext(db, world, userId)
  const { actorContext, run: { threadId } } = ordinary
  const turn = async (messageId: string, runId: string) => {
    const payload = RunExecuteJobPayloadSchema.parse({ actorContext, agentId, threadId, interactive: true,
      messageId, runId, taskId: randomUUID() })
    const verbs = await resolveRunProjectOperatorToolIds(db, { toolPolicy, ...projectOperatorRunInputOfJob(payload,
      { agentId, channelId, organizationId, runId, threadId }) })
    const toolset = await prepareRunExecutorToolset({
      prisma: db, humanAuthorityAdmission: createUoaHumanAdmission(db, { uoaConfigured: false }),
      executorCommandEncryptionSecret: randomUUID(), realtimeTransport: ordinary.realtimeTransport,
    } as never, {
      context: { run: { id: runId }, channel: { id: channelId, organizationId }, agent: { id: agentId } } as never,
      payload, toolPolicy, ticketWork: null, hostOutput: null,
    })
    return [verbs.has('agent_trigger_create'), Boolean(toolset.repositorySetup)]
  }
  assert.deepEqual(await turn(ordinary.run.messageId, ordinary.run.id), [true, false])
  const candidates = await resolveExecutorAvailabilityCandidates(db, actorContext,
    { agentId, projectId, operationKeys: LOCAL_APPS })
  assert.ok(candidates.candidates[0])
  const launch = await launchExecutorRun(db, actorContext, { threadId, agentId, operationKeys: LOCAL_APPS,
    candidateHandle: candidates.candidates[0].handle, content: 'Wait for my setup request in this thread.' })
  assert.ok(launch.kind === 'launched' && launch.lease)
  assert.deepEqual(await turn(launch.message.id, launch.runId), [false, true])
  await db.run.update({ where: { id: launch.runId }, data: { status: 'completed' } })
  const message = await createThreadMessage(db, { actorContext, userId, threadId, rootMessageId: launch.message.id,
    authorship: PERSON_MESSAGE_AUTHORSHIP, content: 'CTO, connect demo/team using PR 7 and the selected ticket.' })
  assert.ok(message.kind === 'created')
  const reply = await operatorContext(db, world, userId, { messageId: message.message.id, threadId })
  await db.run.update({ where: { id: reply.run.id }, data: { status: 'running' } })
  assert.deepEqual(await turn(message.message.id, reply.run.id), [true, true])
  assert.deepEqual(await assertProjectOperatorCall(reply), { projectId })
  const bindings = await db.executorBinding.findMany({ where: { runId: reply.run.id } })
  assert.equal(bindings.length, 2)
  assert.ok(bindings.every(binding => binding.executorId === executorId && binding.leaseId === launch.lease!.id))
})
