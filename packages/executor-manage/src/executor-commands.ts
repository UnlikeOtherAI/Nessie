import { reserveDevStart } from './dev-session-slots.js'
import { standaloneT3Authority, titledT3Start } from './dev-direct-authority.js'
import { standaloneT3Bridge } from './dev-machine-state.js'
import { requestExecutorMonitor } from './executor-monitor.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { isLocalTicketAgent } from './executor-local-ticket-coding.js'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { captureActorAuthorityReference, EXECUTOR_COMMAND_CANCELLED_RESULT, ExecutorCommandEnvelopeSchema,
  type AuthorizedActionContext, type ExecutorCommandEnvelope } from '@nessie/schemas'
import { decryptExecutorCommandJson, encryptExecutorCommandJson,
  executorCommandDigest, executorCommandArgumentDigest } from './executor-command-codec.js'
import { assertExecutorMcpCallPayload } from './executor-coding-session-owner.js'
import { stampExecutorSessionCommandAuthority, verifyExecutorSessionCommandAuthority } from './executor-session-command-authority.js'
import { touchExecutorConversationLeaseForBinding } from './executor-conversation-lease.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { assertExecutorCommandBindingCurrent } from './executor-command-fence.js'
import { readExecutorCommandAuthority, prepareExecutorCommandAuthority,
  type ExecutorCommandAuthorityDeps } from './executor-command-authority.js'

export type ExecutorCommandCreateInput = {
  actorContext?: AuthorizedActionContext
  bindingId: string
  commandId: string
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  expiresAt: Date
  queueJobId: string
  toolCallId: string
  resolveTicketSecret?: (ref: string) => Promise<string | null>
  ticketStartRole?: 'implementer' | 'reviewer'
  payload: Record<string, unknown>
}

/**
 * The worker creates the queue job and ToolCall in its own transaction, then
 * persists this protocol record. Queue JSON contains only `commandId`; raw
 * operation arguments live exclusively in this encrypted column.
 *
 * This is the one record of a dispatch, so it is also where a conversation
 * lease's idle window moves: every command under a live lease counts as use.
 * And it is where an `mcp.call` meets the coding-sessions rule: a call to the
 * bridge that the binding's person may not make is refused
 * (`EXECUTOR_CODING_SESSIONS_OWNER_ONLY`), as is any payload whose `owner` is
 * not exactly the binding's (`executor-coding-session-owner.ts`).
 */
export const createExecutorCommand = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: ExecutorCommandCreateInput,
): Promise<void> => {
  await assertExecutorMcpCallPayload(prisma, input.bindingId, input.payload, input.actorContext)
  const payload = await stampExecutorSessionCommandAuthority(prisma, input.bindingId, input.commandId,
    input.payload, input.actorContext, { resolve: input.resolveTicketSecret, reviewer: input.ticketStartRole === 'reviewer' })
  await touchExecutorConversationLeaseForBinding(prisma, input.bindingId)
  await prisma.executorCommand.create({
    data: {
      argumentDigest: executorCommandArgumentDigest(payload),
      humanAuthority: input.actorContext && isLocalTicketAgent(input.actorContext) && input.payload.owner
        ? captureActorAuthorityReference(input.actorContext) as Prisma.InputJsonObject
        : input.actorContext ? captureHumanAuthorityReference(input.actorContext) : Prisma.JsonNull,
      bindingId: input.bindingId,
      ...(input.ticketStartRole && input.actorContext?.actionContext.ticketWorkId
        ? { ticketStartRole: input.ticketStartRole } : {}),
      deliveryPayloadCiphertext: encryptExecutorCommandJson(input.encryptionSecret, payload),
      id: input.commandId,
      payloadExpiresAt: input.expiresAt,
      queueJobId: input.queueJobId,
      toolCallId: input.toolCallId,
    },
  })
}

const REFUSED_AT_DELIVERY: ReadonlySet<string> = new Set([
  EXECUTOR_ERROR_CODES.BINDING_FENCED,
  EXECUTOR_ERROR_CODES.CODING_SESSIONS_OWNER_ONLY,
  EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID,
])

/** A command that will never be delivered, answered with its terminal result instead. */
const settleUndeliveredCommand = async (
  tx: Prisma.TransactionClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  commandId: string,
  result: Record<string, unknown>,
  now: Date,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`executor-command:${commandId}`}, 0))`
  const settled = await tx.executorCommand.updateMany({
    where: { id: commandId, state: 'leased', startedAt: null },
    data: {
      acknowledgedAt: now,
      resultCiphertext: encryptExecutorCommandJson(encryptionSecret, result),
      resultDigest: executorCommandDigest(result),
      state: 'result_acknowledged',
    },
  })
  if (settled.count) {
    await tx.devSessionSlot.deleteMany({ where: { commandId } })
    await tx.devT3LaunchRoute.deleteMany({ where: { commandId } })
  }
}

/**
 * Daemons see at most one leased command at a time. The linked queue row must
 * already be processing: a queued command is not deliverable merely because a
 * laptop polls quickly.
 */
export const pollExecutorCommandInTransaction = async (
  tx: Prisma.TransactionClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  executorId: string,
  now = new Date(),
  prepared?: { commandId: string; actorContext?: AuthorizedActionContext },
): Promise<ExecutorCommandEnvelope | null> => {
    const command = await tx.executorCommand.findFirst({
      where: {
        ...(prepared ? { id: prepared.commandId } : {}),
        binding: { executorId },
        payloadExpiresAt: { gt: now },
        queueJob: { status: 'processing' },
        state: 'leased',
      },
      include: {
        binding: {
          include: {
            capabilityRevision: { select: { revision: true, descriptor: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    })
    if (!command?.deliveryPayloadCiphertext || !command.payloadExpiresAt) return null
    if (command.cancelRequestedAt) {
      await settleUndeliveredCommand(tx, encryptionSecret, command.id, EXECUTOR_COMMAND_CANCELLED_RESULT, now)
      return null
    }
    let bindingOwnerUserId: string, bindingAgentId: string, bindingRunId: string
    try {
      const current = await assertExecutorCommandBindingCurrent(
        tx,
        command.bindingId,
        { now, actorContext: prepared?.actorContext },
      )
      bindingOwnerUserId = current.owner.actorUserId
      bindingAgentId = current.owner.agentId
      bindingRunId = current.runId
      if (current.executorId !== executorId) {
        throw new ExecutorError(
          EXECUTOR_ERROR_CODES.BINDING_FENCED,
          'Executor command is no longer bound to this daemon.',
        )
      }
    } catch (error) {
      if (!(error instanceof ExecutorError) || (
        error.code !== EXECUTOR_ERROR_CODES.BINDING_FENCED
        && error.code !== EXECUTOR_ERROR_CODES.NOT_FOUND
      )) {
        throw error
      }
      await settleUndeliveredCommand(tx, encryptionSecret, command.id, {
        code: EXECUTOR_ERROR_CODES.BINDING_FENCED, success: false,
      }, now)
      return null
    }
    let payload = decryptExecutorCommandJson(encryptionSecret, command.deliveryPayloadCiphertext)
    // The coding-sessions rule once more, as the daemon collects the command:
    // a refusal is its result, stated in words the model can pass on, and never
    // a poll failure that would hold every later command behind it.
    try {
      await assertExecutorMcpCallPayload(tx, command.bindingId, payload, prepared?.actorContext)
      const scope = await verifyExecutorSessionCommandAuthority(tx, command.bindingId, command.id,
        payload, prepared?.actorContext)
      if (scope) payload = { ...payload, codingSessionAuthority: { ...scope,
        issuedAt: now.toISOString(), expiresAt: new Date(Math.min(now.getTime() + 30_000,
          command.payloadExpiresAt.getTime())).toISOString() } }
    } catch (error) {
      if (!(error instanceof ExecutorError) || !REFUSED_AT_DELIVERY.has(error.code)) throw error
      await settleUndeliveredCommand(tx, encryptionSecret, command.id, {
        code: error.code, message: error.message, success: false,
      }, now)
      return null
    }
    if (command.binding.operationKey === 'mcp.call') {
      const decision = await standaloneT3Authority(tx, executorId, bindingRunId, bindingAgentId, bindingOwnerUserId,
        prepared?.actorContext, payload.args)
      if (decision === null || decision?.refusal) {
        await settleUndeliveredCommand(tx, encryptionSecret, command.id,
          { ...(decision?.refusal ?? { code: 't3_project_access_required' }), success: false }, now)
        return null
      }
      const authority = decision?.authority
      if (authority) {
        if ((payload.args as { tool: string }).tool === 't3_thread_start') {
          // The command deadline uses the same lock before fencing an unanswered start.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`executor-command:${command.id}`}, 0))`
          if (!await tx.executorCommand.count({ where: { id: command.id, state: 'leased', cancelRequestedAt: null } })) {
            return null
          }
        } else {
          const machine = await tx.executor.findUniqueOrThrow({ where: { id: executorId },
            select: { localMcp: true, localMcpObservedAt: true } })
          const code = standaloneT3Bridge(machine, now, authority.baseRef)
          if (code) {
            await settleUndeliveredCommand(tx, encryptionSecret, command.id, { code, success: false }, now)
            return null
          }
          // A checkout comes before a start, which needs a fresh load reading.
          await requestExecutorMonitor(tx, [executorId], now, 180_000)
        }
        payload = { ...await titledT3Start(tx, authority.projectId, payload), standaloneT3Authority: authority }
      }
    }
    const refusal = await reserveDevStart(tx, encryptionSecret, command.binding, command.id, payload, now,
      bindingOwnerUserId)
    if (refusal) {
      await settleUndeliveredCommand(tx, encryptionSecret, command.id, { code: refusal, success: false }, now)
      return null
    }
    if (payload.standaloneT3Authority && await tx.devSessionSlot.count({ where: { commandId: command.id,
      sessionId: 't3-retry' } })) {
      const standaloneT3Authority = { ...payload.standaloneT3Authority as object, reconcileOnly: true }
      payload = { ...payload, standaloneT3Authority }
    }
    let { argumentDigest } = command
    if (payload.standaloneT3Authority) {
      // The Computer checks the digest of the payload it receives, authority included,
      // and names that digest when it asks whether the command was cancelled.
      argumentDigest = executorCommandArgumentDigest(payload)
      await tx.executorCommand.update({ where: { id: command.id }, data: { argumentDigest } })
    }
    return ExecutorCommandEnvelopeSchema.parse({
      argumentDigest,
      bindingFence: command.binding.fence.toString(),
      bindingId: command.bindingId,
      capabilityRevision: command.binding.capabilityRevision.revision,
      commandId: command.id,
      expiresAt: command.payloadExpiresAt.toISOString(),
      idempotencyKey: command.toolCallId,
      operationKey: command.binding.operationKey,
      payload,
    })
}

export const pollExecutorCommand = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  executorId: string,
  now = new Date(),
  deps: ExecutorCommandAuthorityDeps = {},
): Promise<ExecutorCommandEnvelope | null> => {
  const command = await readExecutorCommandAuthority(prisma, executorId, now)
  if (!command) return null
  const prepared = await prepareExecutorCommandAuthority(command, deps.humanAuthority)
  if (!prepared) return null
  return prisma.$transaction(tx => pollExecutorCommandInTransaction(tx, encryptionSecret, executorId, now, prepared))
}
