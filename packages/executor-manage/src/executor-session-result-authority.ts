import { reconcileWithdrawnNativeStart } from './dev-native-cleanup.js'
import { nativeResultCurrent } from './dev-ticket-writer.js'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { canonicalExecutorJson, CODING_MODEL_UNAVAILABLE, CODING_MODEL_UNAVAILABLE_MESSAGE,
  ExecutorManagedSessionEvidenceSchema, ticketQuestionFailure,
  executorCodingSessionResultScope, executorManagedSessionEvidenceInput } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { decryptExecutorCommandJson } from './executor-command-codec.js'
import { reviewedCodingSessionsServer, executorCodingSessionOwnerKey } from './executor-coding-session-owner.js'
import { consumeExecutorPrivateSessionOwner } from './executor-private-session-owner.js'
import type { PreparedExecutorSessionStartAdmission } from './executor-private-session-admission.js'
import { reconcileLocalTicketStartReceipt } from './ticket-work-session-start-receipt.js'
import { verifyExecutorSessionCommandAuthority } from './executor-session-command-authority.js'

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
export const WITHHELD_EXECUTOR_SESSION_RESULT = Object.freeze({ success: false,
  code: 'EXECUTOR_CODING_SESSION_RESULT_WITHHELD', requiresReconciliation: true })

/** This runs BEFORE encrypted result persistence or image-reference acceptance. No result can mint its own target. */
export const validateExecutorSessionResult = async (
  tx: Prisma.TransactionClient, encryption: EncryptionKeyRingInput, executorId: string, commandId: string,
  result: Record<string, unknown>, prepared?: PreparedExecutorSessionStartAdmission | null,
): Promise<Record<string, unknown>> => {
  const command = await tx.executorCommand.findFirst({ where: { id: commandId, binding: { executorId } },
    include: { binding: { include: { capabilityRevision: true, executor: {
      select: { organization: { select: { externalOrgId: true } } },
    } } } } })
  if (!command || command.binding.operationKey !== 'mcp.call') return result
  const payload = command.deliveryPayloadCiphertext
    ? decryptExecutorCommandJson(encryption, command.deliveryPayloadCiphertext) : null
  const args = payload?.args
  const server = reviewedCodingSessionsServer(command.binding.capabilityRevision.descriptor)
  const coding = !!server && record(args) && args.server === server && typeof args.tool === 'string'
  const target = coding && record(args.arguments) && typeof args.arguments.sessionId === 'string'
    ? args.arguments.sessionId : undefined
  const workId = command.binding.ticketWorkId
  const current = !workId || !!payload && (!coding || await nativeResultCurrent(tx, workId, executorId,
    commandId, String(args.tool), target))
  const reconcile = async (withdrawn: boolean) => {
    if (!workId || !coding || args.tool !== 'session_start'
      || !command.binding.standingPolicyId && command.binding.executor.organization.externalOrgId === null) return
    // Older standing-policy bindings have no original generation or stored
    // key. Only the already-verified, sealed command can supply its namespace.
    const owner = payload?.owner
    let ownerKey = command.binding.codingSessionOwnerKey
    if (!ownerKey && command.binding.standingPolicyId && !command.binding.executor.organization.externalOrgId
      && record(owner) && typeof owner.actorUserId === 'string' && typeof owner.agentId === 'string'
      && (owner.contextId === undefined || typeof owner.contextId === 'string')) {
      ownerKey = executorCodingSessionOwnerKey(executorId, { agentId: owner.agentId, actorUserId: owner.actorUserId,
        ...(owner.contextId ? { contextId: owner.contextId } : {}) })
    }
    await reconcileWithdrawnNativeStart(tx, { commandId, executorId, workId,
      ownerKey, generation: command.binding.originalOwnerGeneration,
      hosted: command.binding.executor.organization.externalOrgId !== null,
      withdrawn,
    }, result)
  }
  await reconcile(!current || !!command.cancelRequestedAt || (!prepared && !!command.binding.originalOwnerGeneration))
  if (command.binding.executor.organization.externalOrgId === null) {
    if (command.binding.ticketWorkId && !command.binding.standingPolicyId && !command.binding.originalOwnerGeneration
      && payload && result.success === true && result.isError !== true) {
      await reconcileLocalTicketStartReceipt(tx, {
        executorId, workId: command.binding.ticketWorkId, ownerKey: command.binding.codingSessionOwnerKey,
        commandId, bindingId: command.bindingId, runId: command.binding.runId, role: command.ticketStartRole,
        actor: command.humanAuthority, cancelled: !current || command.cancelRequestedAt !== null,
        server: reviewedCodingSessionsServer(command.binding.capabilityRevision.descriptor),
        payload, result,
      })
    }
    return current && !command.cancelRequestedAt ? result : WITHHELD_EXECUTOR_SESSION_RESULT
  }
  if (!current) return WITHHELD_EXECUTOR_SESSION_RESULT
  if (!payload) return WITHHELD_EXECUTOR_SESSION_RESULT
  if (!record(payload.args)
    || payload.args.server !== reviewedCodingSessionsServer(command.binding.capabilityRevision.descriptor)) {
    return result
  }
  if (!prepared || prepared.commandId !== commandId || command.cancelRequestedAt
    || !await consumeExecutorPrivateSessionOwner(tx, prepared.actor, executorId, prepared.owner)) {
    await reconcile(true)
    return WITHHELD_EXECUTOR_SESSION_RESULT
  }
  let scope
  try { scope = await verifyExecutorSessionCommandAuthority(tx, command.bindingId, commandId, payload, prepared.actor) }
  catch { await reconcile(true); return WITHHELD_EXECUTOR_SESSION_RESULT }
  if (!scope) { await reconcile(true); return WITHHELD_EXECUTOR_SESSION_RESULT }
  if (!Array.isArray(result.content) || result.content.length !== 1) return WITHHELD_EXECUTOR_SESSION_RESULT
  const first = result.content[0]
  if (!record(first) || first.type !== 'text' || typeof first.text !== 'string') return WITHHELD_EXECUTOR_SESSION_RESULT
  let body: unknown
  try { body = JSON.parse(first.text) } catch { return WITHHELD_EXECUTOR_SESSION_RESULT }
  if (!record(body) || canonicalExecutorJson(body.resultScope)
    !== canonicalExecutorJson(executorCodingSessionResultScope(scope))) return WITHHELD_EXECUTOR_SESSION_RESULT
  if (result.success !== true || result.isError === true) {
    if (result.isError === true && scope.operation === 'session_start' && body.code === CODING_MODEL_UNAVAILABLE) {
      return { success: false, isError: true, content: [{ type: 'text', text: JSON.stringify({
        code: CODING_MODEL_UNAVAILABLE, message: CODING_MODEL_UNAVAILABLE_MESSAGE,
      }) }] }
    }
    const question = result.isError === true ? ticketQuestionFailure(scope.operation, body.code) : undefined
    if (question) return { success: false, isError: true, content: [{ type: 'text', text: JSON.stringify(question) }] }
    return { success: false, code: 'EXECUTOR_CODING_SESSION_CALL_REFUSED' }
  }
  const allowed = new Set(scope.admissions.map(row => row.sessionId))
  if (scope.operation === 'session_start') {
    const proof = ExecutorManagedSessionEvidenceSchema.safeParse(body.startEvidence)
    if (!proof.success || proof.data.executorId !== executorId || proof.data.startCommandId !== commandId
      || proof.data.originalOwnerGeneration !== scope.originalOwnerGeneration || proof.data.ownerKey !== scope.ownerKey
      || proof.data.sessionId !== body.sessionId || body.startPhase !== 'request_and_host_created'
      || proof.data.evidenceDigest !== createHash('sha256')
        .update(executorManagedSessionEvidenceInput(proof.data)).digest('hex')) return WITHHELD_EXECUTOR_SESSION_RESULT
    const prior = await tx.executorPrivateSessionAdmission.findFirst({ where: { OR: [
      { commandId }, { executorId, sessionId: proof.data.sessionId },
    ] } })
    if (prior && (prior.commandId !== commandId || prior.sessionId !== proof.data.sessionId
      || prior.generationId !== proof.data.originalOwnerGeneration || prior.evidenceDigest !== proof.data.evidenceDigest
      || prior.ownerKey !== proof.data.ownerKey || prior.executorId !== executorId)) {
      throw new Error('EXECUTOR_SESSION_ADMISSION_CONFLICT')
    }
    const observed = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: {
      executorId, sessionId: proof.data.sessionId,
    } }, select: { firstObservedAt: true } })
    if (!prior && observed && (!observed.firstObservedAt || observed.firstObservedAt < command.createdAt)) {
      return WITHHELD_EXECUTOR_SESSION_RESULT
    }
    allowed.add(proof.data.sessionId)
  }
  const visit = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.every(visit)
    if (!record(value)) return true
    if ('sessionId' in value && (typeof value.sessionId !== 'string' || !allowed.has(value.sessionId))) return false
    return Object.entries(value).every(([key, row]) => key === 'resultScope' || visit(row))
  }
  if (!visit(body)) return WITHHELD_EXECUTOR_SESSION_RESULT
  if (scope.operation === 'session_list') {
    if (!Array.isArray(body.sessions) || body.sessions.length !== allowed.size) return WITHHELD_EXECUTOR_SESSION_RESULT
    const seen = new Set<string>()
    for (const row of body.sessions) {
      if (!record(row) || typeof row.sessionId !== 'string' || seen.has(row.sessionId)) return WITHHELD_EXECUTOR_SESSION_RESULT
      seen.add(row.sessionId)
    }
  }
  // The server-owned scope never becomes model-visible tool output.
  const data = { ...body }
  delete data.resultScope
  return { success: true, content: [{ type: 'text', text: JSON.stringify(data) }] }
}
