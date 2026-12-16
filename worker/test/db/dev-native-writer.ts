import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { executorManagedSessionEvidenceInput } from '@nessie/schemas'
import { nativeResultCurrent, reserveTicketWriter, type WriterFence } from '../../../packages/executor-manage/src/dev-ticket-writer.js'
import { validateExecutorSessionResult, WITHHELD_EXECUTOR_SESSION_RESULT }
  from '../../../packages/executor-manage/src/executor-session-result-authority.js'
import { takeExecutorCodingSessionClosesInTransaction }
  from '../../../packages/executor-manage/src/executor-coding-session-closes.js'
import { LANE_SECRET } from './executor-lane-fixture.js'
import { validateScopedCodingResult } from '../../../executor/src/coding-session/session-result-authority.js'
import { executorCodingSessionResultScope, type ExecutorCodingSessionAuthority } from '@nessie/schemas'

export async function checkNativeGuards(prisma: PrismaClient, fence: WriterFence, executorId: string,
  commandId: string, ownerKey: string) {
  const { workId } = fence
  const simulate = async (fn: (tx: Prisma.TransactionClient) => Promise<void>) => {
    const rollback = new Error('Roll back one independent command outcome')
    await assert.rejects(prisma.$transaction(async tx => { await fn(tx); throw rollback }), error => error === rollback)
  }
  const where = { id: commandId }
  await simulate(async tx => {
    assert.equal(await nativeResultCurrent(tx, workId, executorId, commandId), true)
    assert.equal(await nativeResultCurrent(tx, workId, executorId, randomUUID()), false)
    assert.equal(await nativeResultCurrent(tx, workId, randomUUID(), commandId), false)
    await tx.task.update({ where: { id: fence.taskId }, data: { assignmentRevision: { increment: 1 } } })
    assert.equal(await nativeResultCurrent(tx, workId, executorId, commandId), false)
  })
  await simulate(async tx => {
    // The poller on the old replica dispatched an implementer before this assignment.
    const thread = await tx.thread.create({ data: { channelId: (await tx.agentTicketWork.findUniqueOrThrow({
      where: { id: workId }, select: { thread: { select: { channelId: true } } } })).thread!.channelId,
    agentId: fence.agentId } })
    const old = await tx.agentTicketWork.create({ data: { taskId: fence.taskId, agentId: fence.agentId,
      organizationId: fence.organizationId, projectId: fence.projectId, threadId: thread.id,
      status: 'cancelled', endedReason: 'left_flow', endedAt: new Date() } })
    const cmd = await tx.executorCommand.findUniqueOrThrow({ where })
    await tx.executorBinding.update({ where: { id: cmd.bindingId }, data: { ticketWorkId: old.id } })
    await tx.devTicketWriter.delete({ where })
    await tx.$executeRaw`DELETE FROM dev_session_slots WHERE command_id = ${commandId}::uuid`
    const start = () => reserveTicketWriter(tx, { ...fence, machineId: randomUUID(), id: randomUUID(),
      source: 't3', requestKey: randomUUID(), intent: {} })
    assert.equal(await start(), false)
    await tx.executorCommand.update({ where, data: { state: 'result_acknowledged' } })
    const origin = { executorId, policyId: randomUUID(), startedAt: new Date().toISOString() }
    for (const row of [{ startReceipt: origin, released: false }, origin]) {
      await tx.agentTicketWork.update({ where: { id: old.id }, data: { sessionOrigins: { [randomUUID()]: row } } })
      assert.equal(await start(), false)
    }
  })
  for (const mode of ['hosted', 'standing', 'local']) await simulate(async tx => {
    const hosted = mode === 'hosted'
    const sessionId = randomUUID()
    const generation = randomUUID()
    const proof = { kind: 'managed_start' as const, originalOwnerGeneration: generation,
      sessionId, executorId, ownerKey, startCommandId: commandId }
    const evidenceDigest = createHash('sha256').update(executorManagedSessionEvidenceInput(proof)).digest('hex')
    const original = await tx.executorCommand.findUniqueOrThrow({ where, include: { binding: {
      include: { capabilityRevision: true, executor: { include: { organization: true } } },
    } } })
    // The command, encrypted payload, database reservation and close request are real.
    // Present a withdrawn original-owner binding or a legacy standing-policy binding.
    const binding = original.binding
    binding.executor.organization.externalOrgId = hosted ? randomUUID() : null
    binding.standingPolicyId = mode === 'standing' ? randomUUID() : null
    binding.codingSessionOwnerKey = hosted ? ownerKey : null
    binding.originalOwnerGeneration = hosted ? generation : null
    await tx.devTicketWriter.update({ where, data: { withdrawnAt: new Date() } })
    const source = new Proxy(tx, { get(target, key, receiver) {
      if (key === 'executorCommand') return { findFirst: async () => original }
      return Reflect.get(target, key, receiver)
    } })
    const close = async (digest: string) => {
      const answer = await validateExecutorSessionResult(source, LANE_SECRET, executorId, commandId,
        { success: true, content: [{ type: 'text', text: JSON.stringify({ sessionId,
          startPhase: 'request_and_host_created', ...(hosted ? { startEvidence: { ...proof, evidenceDigest: digest } } : {}) }) }] })
      assert.deepEqual(answer, WITHHELD_EXECUTOR_SESSION_RESULT)
    }
    if (hosted) {
      await close('a'.repeat(64))
      assert.equal((await tx.devTicketWriter.findUniqueOrThrow({ where })).sessionId, null)
    }
    await tx.executorCodingSessionCloseRequest.create({ data: { executorId, ownerKey, sessionId,
      reason: 'ticket_left_flow', createdAt: new Date(Date.now() - 2 * 86400_000) } })
    await close(evidenceDigest)
    assert.equal((await tx.devTicketWriter.findUniqueOrThrow({ where })).sessionId, sessionId)
    assert.equal(await tx.executorCodingSessionCloseRequest.count({ where: { ownerKey, executorId, sessionId } }), 1)
    assert.equal(await nativeResultCurrent(tx, workId, executorId, commandId), false)
    assert.equal((await tx.devSessionSlot.findUniqueOrThrow({ where: { commandId } })).sessionId, sessionId)
    const pending = await tx.executorCodingSessionCloseRequest.findFirstOrThrow({
      where: { executorId, ownerKey, sessionId } })
    assert.ok(pending.createdAt >= (await tx.devTicketWriter.findUniqueOrThrow({ where })).withdrawnAt!)
    const now = new Date(Date.now() + 2 * 86400_000)
    await takeExecutorCodingSessionClosesInTransaction(tx, { executorId, now, localMcp: [] })
    assert.equal((await tx.devTicketWriter.findUniqueOrThrow({ where })).releasedAt, null)
    await takeExecutorCodingSessionClosesInTransaction(tx, { executorId, now,
      localMcp: [{ server: 'coding-sessions', available: true, observedAt: now.toISOString(), codingSessions: [] }] })
    assert.ok((await tx.devTicketWriter.findUniqueOrThrow({ where })).releasedAt)
    assert.equal(await tx.devSessionSlot.count({ where: { commandId } }), 0)
  })
  for (const code of ['coding_session_quota_exceeded', 'coding_session_config_changed',
    'coding_session_invalid_arguments', 'coding_session_start_outcome_unknown']) await simulate(async tx => {
    const grant: ExecutorCodingSessionAuthority = { version: 1, executorId, originalOwnerGeneration: randomUUID(),
      ownerKey, commandId, operation: 'session_start', purpose: 'control', issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 25_000).toISOString(), connectionEpoch: '1', authorizationRevision: 1,
      filter: {}, admissions: [] }
    const resultScope = executorCodingSessionResultScope(grant)
    const raw = { isError: true, content: [{ type: 'text', text: JSON.stringify({ code, resultScope }) }] }
    const scoped = validateScopedCodingResult(raw, grant)
    const result = code === 'coding_session_invalid_arguments'
      ? { ...raw, content: [{ type: 'text', text: JSON.stringify({
        code: 'EXECUTOR_CODING_SESSION_CALL_REFUSED', startPhase: 'refused_before_spawn', resultScope }) }] }
      : scoped
    await validateExecutorSessionResult(tx, LANE_SECRET, executorId, commandId, { ...result, success: false })
    assert.equal(Boolean((await tx.devTicketWriter.findUniqueOrThrow({ where })).releasedAt),
      code !== 'coding_session_start_outcome_unknown')
  })
}
