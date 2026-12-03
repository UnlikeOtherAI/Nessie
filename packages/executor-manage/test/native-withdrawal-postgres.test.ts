import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { preparePrivateTicketOwnerGrant, carryPrivateTicketOwnerGrant,
  preparePrivateTicketComputerOwner, captureHumanAuthorityReference } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import { assertExecutorCommandBindingCurrent } from '../src/executor-command-fence.js'
import { assertExecutorMcpCallPayload, executorCodingSessionOwnerKey } from '../src/executor-coding-session-owner.js'
import { reportExecutorHeartbeat } from '../src/executor-daemon.js'
import { recordAuthorizedExecutorCommandReceipt } from '../src/executor-daemon-control.js'
import { executorCommandDigest } from '../src/executor-command-codec.js'
import { setExecutorAgentAccessInTransaction } from '../src/executor-agent-access.js'
import { renewExecutorOwnerInTransaction } from '../src/executor-owner-renewal.js'
import { revokeCapturedUoaCredentials } from '../../runtime/src/uoa-revocation-credentials.js'
import { bindTicketExecutors } from '../src/executor-ticket-binding.js'
import { originalCodingFixture } from './original-coding-fixture.js'
import { mintPrivateAssignmentGrant, mintPrivateAssignmentProof } from './private-assignment-fixture.js'
import { prepareActorHumanAuthority } from '@nessie/runtime'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a dispatched start must finish before fresh machine observations release its withdrawn namespace', async () => {
  const f = await originalCodingFixture()
  try {
    const binding = await f.bind()
    const commandId = await f.command(binding)
    assert.equal((await f.poll())?.commandId, commandId)
    const receipt = async (state: 'accepted' | 'started' | 'result_acknowledged', at = new Date()) => {
      const result = state === 'result_acknowledged'
        ? { success: false, code: 'EXECUTOR_COMMAND_CANCELLED' } : undefined
      const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), receipt: {
        state, commandId, occurredAt: at.toISOString(),
        ...(result ? { resultDigest: executorCommandDigest(result) } : {}),
      } }
      await recordAuthorizedExecutorCommandReceipt(f.prisma, f.encryption, {
        ...payload, signature: f.signControl('receipt', payload), result,
      }, at, { humanAuthority: f.admission })
    }
    await receipt('accepted')
    await receipt('started')
    for (const state of ['denied', 'allowed'] as const) {
      await f.prisma.$transaction(tx => setExecutorAgentAccessInTransaction(tx, f.owner,
        { executorId: f.executorId, agentId: f.agentId, state }))
    }
    await f.connect()
    const successor = await f.bind()
    const use = () => f.command(successor, f.owner, 'session_list')
    const base = Date.now()
    const beat = (elapsed: number, complete = true) => {
      const now = new Date(base + elapsed)
      const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), observedAt: now.toISOString(),
        localMcp: [{ server: 'coding-sessions', available: true, observedAt: now.toISOString(),
          codingSessions: [], codingSessionsComplete: complete }] }
      return reportExecutorHeartbeat(f.prisma, { ...payload, signature: f.signControl('heartbeat', payload) }, now)
    }
    assert.ok((await beat(90_000)).codingSessionClose?.some(row => row.ownerKey === f.ownerKey))
    assert.ok((await beat(180_000)).codingSessionClose?.some(row => row.ownerKey === f.ownerKey))
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    await receipt('result_acknowledged', new Date(base + 181_000))
    await beat(250_000)
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    await beat(320_000, false)
    await assert.rejects(use(), /confirm the withdrawn coding sessions/u)
    await beat(390_000)
    assert.ok(await use())
  } finally { await f.cleanup() }
})

dbTest('original private/ticket sources survive run retention and system withdrawal reaches signed machine control after membership loss', async () => {
  const f = await originalCodingFixture()
  const tasks: string[] = [], triggers: string[] = [], works: string[] = []
  try {
    const started = await f.start()
    const original = f.owner.actionContext.uoaIdentity!
    const related = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: true })
    const unrelated = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    const payload = { args: { server: 'coding-sessions', tool: 'session_list' },
      owner: { actorUserId: f.ownerId, agentId: f.agentId } }
    await f.prisma.$transaction(tx => assertExecutorCommandBindingCurrent(tx, started.binding.bindingId,
      { actorContext: f.owner }))
    // The binding still carries the run's own captured source: another sign-in cannot dispatch it.
    await assert.rejects(f.prisma.$transaction(tx => assertExecutorCommandBindingCurrent(tx,
      started.binding.bindingId, { actorContext: unrelated })), /original sign-in proof/u)
    await assertExecutorMcpCallPayload(f.prisma, started.binding.bindingId, payload, f.owner)
    // Coding-session control binds to the owner, so another live sign-in of the owner is the owner.
    await assertExecutorMcpCallPayload(f.prisma, started.binding.bindingId, payload, unrelated)
    await assert.rejects(assertExecutorMcpCallPayload(f.prisma, started.binding.bindingId, payload,
      await f.actorFor(f.memberId)), 'a different person never controls the owner\'s coding sessions')
    const program = await mintPrivateAssignmentGrant(f, f.ownerId)
    const programActor = await prepareActorHumanAuthority(f.admission, { ...f.sourceFor(f.ownerId),
      actionContext: { requestId: randomUUID(), uoaIdentity: program.identity } }, { fresh: true })
    assert.ok(programActor.actorContext)
    await assert.rejects(assertExecutorMcpCallPayload(f.prisma, started.binding.bindingId, payload,
      programActor.actorContext), 'a program grant no computer holds never controls')
    const revoked = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    const revokedId = revoked.actionContext.uoaIdentity!.assuranceCredentialId!
    await f.raw.uoaAssuranceCredential.update({ where: { id: revokedId }, data: { revokedAt: new Date() } })
    await assert.rejects(assertExecutorMcpCallPayload(f.prisma, started.binding.bindingId, payload, revoked),
      'a revoked sign-in never controls')
    await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    f.setEpoch(f.ownerId, 2)
    assert.equal((await prepareActorHumanAuthority(f.admission, f.sourceFor(f.ownerId), { fresh: true }))
      .decision.status, 'denied', 'an older-epoch sign-in is refused before it can reach control')
    f.setEpoch(f.ownerId, 1)
    const origin = { userId: f.ownerId, organizationId: f.organizationId, teamId: f.teamId, uoaIdentity: original }
    const grant = await preparePrivateTicketOwnerGrant(f.admission, { origin, ownerUserId: f.ownerId })
    assert.ok(grant.grant)
    const machine = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: f.agentId },
      tenant: { organizationId: f.organizationId, teamId: f.teamId }, actionContext: { requestId: 'original-native-ticket',
        purpose: 'ticket.work', ticketWorkId: randomUUID(), authorizerOrigin: origin } })
    const carried = carryPrivateTicketOwnerGrant(machine, grant.grant)!
    assert.ok(await preparePrivateTicketComputerOwner(carried, f.ownerId, origin))
    assert.equal(await preparePrivateTicketComputerOwner(carried, f.ownerId, null), null)
    assert.equal(await preparePrivateTicketComputerOwner(carried, f.ownerId,
      { ...origin, uoaIdentity: unrelated.actionContext.uoaIdentity! }), null)
    assert.equal(await preparePrivateTicketComputerOwner(carried, f.adminId), null)
    assert.equal(await preparePrivateTicketComputerOwner(JSON.parse(JSON.stringify(carried)), f.ownerId), null)
    const task = await f.raw.task.create({ data: { organizationId: f.organizationId, projectId: f.projectId,
      title: 'Oprav přihlášení', status: 'in_progress' } }); tasks.push(task.id)
    const trigger = await f.raw.agentTrigger.create({ data: { agentId: f.agentId, type: 'ticket_changed',
      enabled: true, status: 'active', config: {} } }); triggers.push(trigger.id)
    const work = await f.raw.agentTicketWork.create({ data: { organizationId: f.organizationId, projectId: f.projectId,
      taskId: task.id, agentId: f.agentId, triggerId: trigger.id, threadId: f.threadId, status: 'active', ownerOrigin: origin } })
    works.push(work.id)
    const kickoff = await f.raw.message.create({ data: { threadId: f.threadId, role: 'system', content: 'Synthetic pickup',
      metadata: { ticketWorkKickoff: { workId: work.id,
        events: [{ at: new Date().toISOString(), reason: 'pickup', text: 'Synthetic work started' }] } } } })
    const run = await f.raw.run.create({ data: { threadId: f.threadId, agentId: f.agentId,
      triggerMessageId: kickoff.id, status: 'running' } })
    const ticketActor = carryPrivateTicketOwnerGrant({ ...machine,
      actionContext: { ...machine.actionContext, ticketWorkId: work.id } }, grant.grant)!
    const job: RunExecuteJobPayload = { actorContext: ticketActor, agentId: f.agentId, interactive: false,
      messageId: kickoff.id, runId: run.id, taskId: randomUUID(), threadId: f.threadId }
    await bindTicketExecutors(f.prisma, { job, runId: run.id, workId: work.id })
    const bindings = await f.raw.executorBinding.findMany({ where: { runId: run.id } })
    assert.equal(bindings.length, 2)
    assert.equal(ticketActor.actionContext.effectiveUserId, undefined, 'a machine actor never becomes a human')
    const ticket = bindings.find(binding => binding.operationKey === 'mcp.call')!
    const ticketKey = executorCodingSessionOwnerKey(f.executorId, { actorUserId: f.ownerId, agentId: f.agentId,
      contextId: 'ticket:' + work.id + ':' + task.id })
    assert.equal(ticket.codingSessionOwnerKey, ticketKey)
    assert.ok(ticket.originalOwnerGeneration)
    assert.deepEqual((captureHumanAuthorityReference(machine).actionContext as Record<string,
      unknown>).authorizerOrigin, origin)
    await f.raw.agentTicketWork.delete({ where: { id: work.id } }); works.length = 0
    await f.raw.agentTrigger.delete({ where: { id: trigger.id } }); triggers.length = 0
    await f.raw.task.delete({ where: { id: task.id } }); tasks.length = 0
    // Retire the commands before their restricted ToolCall references and runs.
    // Persistent owner sources must survive removal of all of that mutable work.
    await f.raw.executorCommand.deleteMany({ where: { binding: { runId: { in: [run.id, started.binding.runId] } } } })
    await f.raw.run.deleteMany({ where: { id: { in: [run.id, started.binding.runId] } } })
    assert.equal(await f.raw.executorBinding.count({ where: { runId: run.id } }), 0)
    assert.ok(await f.raw.executorCodingSessionSource.findFirst({ where: { executorId: f.executorId,
      ownerKey: ticketKey } }))
    await f.prisma.$transaction(tx => revokeCapturedUoaCredentials(tx, [original.assuranceCredentialId!], new Date()))
    const withdrawn = await f.raw.executorCodingSessionCloseRequest.findMany({
      where: { executorId: f.executorId, resolvedAt: null } })
    assert.ok(withdrawn.some(row => row.ownerKey === f.ownerKey))
    assert.ok(withdrawn.some(row => row.ownerKey === ticketKey), 'deleted mutable work cannot erase persistent withdrawal')
    f.allowed.delete(f.ownerId)
    await f.connect()
    const heartbeat = async (emptyReport: boolean, elapsed = 90_000) => {
      // Closure evidence must postdate the request beyond the clock-skew margin.
      const now = new Date(Date.now() + (emptyReport ? elapsed : 1_000))
      const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), observedAt: now.toISOString(),
        ...(emptyReport ? { localMcp: [{ server: 'coding-sessions', available: true,
          observedAt: now.toISOString(), codingSessionsComplete: true, codingSessions: [] }] } : {}) }
      return reportExecutorHeartbeat(f.prisma, { ...payload, signature: f.signControl('heartbeat', payload) }, now)
    }
    const delivered = await heartbeat(false)
    assert.ok(delivered.codingSessionClose?.some(close => close.ownerKey === ticketKey),
      'actual signed machine control delivers withdrawal without fresh human membership')
    assert.deepEqual((await heartbeat(true)).codingSessionClose ?? [], [], 'the daemon stops receiving owner-wide closes')
    await heartbeat(true, 180_000)
    assert.equal(await f.raw.executorCodingSessionCloseRequest.count({ where: { executorId: f.executorId,
      ownerKey: ticketKey, resolvedAt: null } }), 0, 'a fresh scan after offers stopped lifts the fence')
    const terminal = await f.raw.executorCodingSessionSource.findFirstOrThrow({ where: { executorId: f.executorId,
      ownerKey: f.ownerKey } })
    assert.ok(terminal.withdrawnAt)
    await assert.rejects(f.raw.executorCodingSessionSource.update({ where: { id: terminal.id },
      data: { withdrawnAt: null } }), /terminal withdrawal/u)
    f.allowed.add(f.ownerId)
    await f.prisma.$transaction(tx => renewExecutorOwnerInTransaction(tx, related, f.executorId))
    await f.connect()
    const fresh = await f.bind(related)
    await assertExecutorMcpCallPayload(f.prisma, fresh.bindingId, payload, related)
    assert.equal((await f.raw.executorCodingSessionSource.findUniqueOrThrow({ where: { id: terminal.id } }))
      .withdrawnAt?.getTime(), terminal.withdrawnAt.getTime(), 'explicit proven renewal creates a new source, never restores the old one')
    assert.equal(await preparePrivateTicketComputerOwner(carried, f.ownerId), null)
    assert.equal(await f.raw.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
    assert.equal(await f.raw.teamMember.count({ where: { teamId: f.teamId } }), 0)
  } finally {
    await f.raw.agentTicketWork.deleteMany({ where: { id: { in: works } } })
    await f.raw.agentTrigger.deleteMany({ where: { id: { in: triggers } } })
    await f.raw.task.deleteMany({ where: { id: { in: tasks } } })
    await f.cleanup()
  }
})
