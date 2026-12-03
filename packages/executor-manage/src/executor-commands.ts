import { Prisma, type PrismaClient } from '@prisma/client'
import { assertLocalTicketStartAvailable } from './local-ticket-coding-sessions.js'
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
import { collectableExecutorCommand, readExecutorCommandAuthority, prepareExecutorCommandAuthority,
  type ExecutorCommandAuthorityDeps } from './executor-command-authority.js'

export type ExecutorCommandCreateInput = {
  actorContext?: AuthorizedActionContext
  bindingId: string
  commandId: string
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
  expiresAt: Date
  queueJobId: string
  toolCallId: string
  ticketStartRole?: 'implementer' | 'reviewer'
  ticketReview?: { key: string; generation: string }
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
  if (input.ticketStartRole && isLocalTicketAgent(input.actorContext) && '$transaction' in prisma) {
    return prisma.$transaction(tx => createExecutorCommand(tx, input))
  }
  await assertExecutorMcpCallPayload(prisma, input.bindingId, input.payload, input.actorContext)
  const payload = await stampExecutorSessionCommandAuthority(prisma, input.bindingId, input.commandId,
    input.payload, input.actorContext)
  const local = isLocalTicketAgent(input.actorContext) ? input.actorContext : null
  if (local && input.ticketStartRole) await assertLocalTicketStartAvailable(prisma, input.bindingId,
    local.actionContext.ticketWorkId, local.actor.actorId, input.ticketStartRole)
  await touchExecutorConversationLeaseForBinding(prisma, input.bindingId)
  await prisma.executorCommand.create({
    data: {
      argumentDigest: executorCommandArgumentDigest(payload),
      humanAuthority: input.actorContext && isLocalTicketAgent(input.actorContext) && input.payload.owner
        ? captureActorAuthorityReference(input.actorContext) as Prisma.InputJsonObject
        : input.actorContext ? captureHumanAuthorityReference(input.actorContext) : Prisma.JsonNull,
      bindingId: input.bindingId,
      ...(input.ticketStartRole && isLocalTicketAgent(input.actorContext)
        ? { ticketStartRole: input.ticketStartRole, ticketStartDelivered: false,
          ...(input.ticketStartRole === 'reviewer' && input.ticketReview
            ? { ticketReviewKey: input.ticketReview.key, ticketReviewGeneration: input.ticketReview.generation }
            : {}) } : {}),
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
  await tx.executorCommand.updateMany({
    where: { id: commandId, state: 'leased', OR: [{ ticketStartDelivered: false }, { ticketStartDelivered: null }] },
    data: {
      acknowledgedAt: now,
      resultCiphertext: encryptExecutorCommandJson(encryptionSecret, result),
      resultDigest: executorCommandDigest(result),
      state: 'result_acknowledged',
    },
  })
  // Its first poll may already have committed. A refusal of redelivery cannot settle the original handoff.
  await tx.executorCommand.updateMany({ where: { id: commandId, state: 'leased', ticketStartDelivered: true,
    cancelRequestedAt: null }, data: { cancelRequestedAt: now } })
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
        ...collectableExecutorCommand,
      },
      include: {
        binding: {
          include: {
            capabilityRevision: { select: { revision: true } },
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
    try {
      const current = await assertExecutorCommandBindingCurrent(
        tx,
        command.bindingId,
        { now, actorContext: prepared?.actorContext },
      )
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
      if (command.ticketStartRole && command.ticketStartDelivered === false) {
        const actor = prepared?.actorContext
        if (!isLocalTicketAgent(actor)) throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
          'The ticket start has no current local binding.')
        await assertLocalTicketStartAvailable(tx, command.bindingId, actor.actionContext.ticketWorkId,
          actor.actor.actorId, command.ticketStartRole, command.id)
        if (command.ticketReviewKey && command.ticketReviewGeneration && !await tx.agentTicketWork.findFirst({ where: {
          id: actor.actionContext.ticketWorkId, status: 'active', AND: [
            { deliveryReceipt: { path: ['reviewKey'], equals: command.ticketReviewKey } },
            { deliveryReceipt: { path: ['generation'], equals: command.ticketReviewGeneration } },
          ],
        }, select: { id: true } })) throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
          'The pull request or review request changed before this review started.')
        const offered = await tx.executorCommand.updateMany({ where: { id: command.id, state: 'leased',
          cancelRequestedAt: null, payloadExpiresAt: { gt: new Date() }, ticketStartDelivered: false },
          data: { ticketStartDelivered: true } })
        if (!offered.count) return null
      }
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
    return ExecutorCommandEnvelopeSchema.parse({
      argumentDigest: command.argumentDigest,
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
