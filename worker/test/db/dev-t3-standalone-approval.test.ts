import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { assertRunAdmission, recordManualStartDelivery } from '@nessie/db'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { launchLocalApps, leaseTestPrisma, seedLeaseWorld } from '../../../packages/executor-manage/test/lease-fixture.js'
import { resolveApprovalRequest } from '../../../api/src/services/approvals.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { persistRunCheckpoint } from '../../src/run/execute/checkpoint.js'
import { suspendRunForApproval } from '../../src/run/execute/approval-suspend.js'
import { provisionDecision } from '../../src/run/dev-ticket-provision.js'
import { localFixtureAdmission, prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import type { RunContext, ExecutionDependencies } from '../../src/run/execute/types.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

test('standalone setup parks, accepts the pairing owner approval, and resumes without installing',
  { skip: !process.env.DATABASE_URL }, async () => {
    const prisma = leaseTestPrisma()
    const world = await seedLeaseWorld(prisma, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
    const { agentId, channelId, executorId: machineId, holderId, organizationId, projectId, threadId } = world
    const teamId = world.holderContext.tenant.teamId!
    const admission = localFixtureAdmission(prisma)
    try {
      await prisma.teamMember.create({ data: { teamId, userId: holderId } })
      await prisma.project.update({ where: { id: projectId }, data: { teamId } })
      await prisma.projectMember.create({ data: { projectId, userId: holderId, role: 'owner' } })
      await prisma.channelMember.create({ data: { channelId, userId: holderId } })
      const agent = await prisma.agent.update({ where: { id: agentId }, data: { teamId } })
      const channel = await prisma.channel.findUniqueOrThrow({ where: { id: channelId } })
      const { run: original, message } = await launchLocalApps(world)
      const messageId = message.id
      const actorContext = await prepareLocalFixtureActor(prisma, world.holderContext)
      const run = await prisma.$transaction(async tx => {
        const origin = await recordManualStartDelivery(tx, actorContext, { agentId },
          { kind: 'computer_launch', subjectId: threadId, actionKey: messageId })
        const admitted = await tx.run.update({ where: { id: original.id }, data: { status: 'running',
          triggerDeliveryId: origin.triggerDeliveryId,
          authorizationOrigin: world.holderContext, authorityCapturePending: false } })
        await assertRunAdmission(tx, { runId: admitted.id, agentId, threadId, messageId, actorContext })
        return admitted
      })
      const task = await prisma.task.create({ data: { organizationId, projectId, title: 'Review .NET setup', runId: run.id } })
      const consumedSources = createConsumedSourceSink()
      const context = { agent, run, task, channel: { ...channel, owningTeamId: teamId }, boundAgentIds: [agentId],
        consumedSources } as unknown as RunContext
      const name = 'dev_thread_provision'
      const args = { machineId, component: 'dotnet', version: '10', operation: 'install_sdk' }
      const auth = { agentKind: 'shared' as const, allowedToolIds: new Set([name]), toolPolicy: { [name]: true },
        resolvedBuiltinToolIds: new Set([name]), projectDelegatedToolIds: new Set([name]),
        maySuspendForApproval: true, parentAgentId: null, resumeState: { actorContext, interactive: true, messageId } }
      const hooks = { deepWaterHandoffGuard: { suppressBuiltin: async () => false } as never,
        emitAudit: async () => undefined }
      const gate = await authorizeToolExecution(prisma, actorContext, context, name, args, randomUUID(), auth, hooks)
      if (gate.decision !== 'suspend') assert.fail(JSON.stringify(gate))
      const approvalId = gate.approval.id
      await persistRunCheckpoint(prisma, { investigation: {}, agentId, organizationId, runId: run.id, threadId,
        taskId: task.id, basis: [], disclosureSources: [], generation: 1, note: 'Setup', reason: 'approval_required',
        rootMessageId: null, sources: [] })
      const checkpoint = await prisma.runCheckpoint.findFirstOrThrow({ where: { runId: run.id } })
      const deps = { prisma, realtimeTransport: { publishWs: async () => undefined, publishSse: async () => undefined },
        humanAuthorityAdmission: admission } as unknown as ExecutionDependencies
      await suspendRunForApproval(deps, RunExecuteJobPayloadSchema.parse({ actorContext, agentId, runId: run.id,
        threadId, taskId: task.id, messageId, interactive: true }), context, { approvalId, notice: gate.approval.notice,
        checkpointId: checkpoint.id, toolName: name, invocations: [], responseText: '' })
      assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status, 'waiting_approval')
      const approved = await resolveApprovalRequest(prisma, approvalId, actorContext, 'approved', undefined, admission)
      assert.ok(approved && !('error' in approved), JSON.stringify(approved))
      const continuation = await prisma.run.findFirst({ where: { continuationOfRunId: run.id } })
      assert.ok(continuation, approved.approval.resolutionNote ?? 'The approval did not resume the run.')
      const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['runId'], equals: continuation.id } } })
      const next = RunExecuteJobPayloadSchema.parse(job.payload)
      assert.equal(next.resumedByUserId, holderId)
      assert.deepEqual(next.preparedToolCalls![0]!.arguments, args)
      await prisma.run.update({ where: { id: continuation.id }, data: { status: 'running' } })
      const nextActor = await prepareLocalFixtureActor(prisma, next.actorContext)
      const resumed = { prisma, agentId, actorContext: nextActor, run: {
        id: continuation.id, threadId, resumedByUserId: next.resumedByUserId,
      } } as BuiltinToolRuntimeContext
      assert.equal((await provisionDecision(resumed, { ...args, approvalId })).state, 'awaiting_operator_setup')
      await assert.rejects(provisionDecision(resumed, { ...args, version: '9', approvalId }), /approval required/)
      await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId: holderId } } })
      await assert.rejects(provisionDecision(resumed, { ...args, approvalId }), /Computer setup unavailable/)
    } finally {
      await prisma.queueJob.deleteMany({ where: { payload: { path: ['actorContext', 'tenant', 'organizationId'],
        equals: organizationId } } })
      await prisma.project.updateMany({ where: { id: projectId }, data: { teamId: null } })
      await world.cleanup()
      await prisma.$disconnect()
    }
  })
