import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, matchesActorAuthorityReference,
  ExecutorSessionAuthorityCheckSchema, executorCodingSessionResultScope,
  type ExecutorSessionAuthorityCheck, type ExecutorSessionAuthorityChecked } from '@nessie/schemas'
import { prepareActorHumanAuthority, type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { decryptExecutorCommandJson, executorCommandDigest } from './executor-command-codec.js'
import { verifyExecutorSessionCommandAuthority } from './executor-session-command-authority.js'
import { assertExecutorCommandBindingCurrent } from './executor-command-fence.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { prepareSessionViewLeases, consumeSessionViewLease } from './executor-session-view-authority.js'
import { prepareSessionActions, consumeSessionActionAuthority } from './executor-session-actions.js'

const denied = () => new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID,
  'Original session authority is unavailable.')

/** This is a fresh consume for one existing operation, never a machine-to-human authority conversion. */
export const checkExecutorSessionAuthority = async (
  db: PrismaClient, encryption: EncryptionKeyRingInput, value: ExecutorSessionAuthorityCheck,
  admission?: HumanAuthorityAdmission,
): Promise<ExecutorSessionAuthorityChecked> => {
  const input = ExecutorSessionAuthorityCheckSchema.parse(value)
  const { signature, ...payload } = input
  const control = { ...input, signature, payload, type: 'session_authority' as const }
  await authorizeExecutorDaemonControlCall(db, control, async () => undefined)
  if (input.kind === 'action') {
    const entries = await prepareSessionActions(db, input.executorId, admission, new Date())
    const entry = entries.find(row => row.action.id === input.commandId)
    if (!entry) throw denied()
    return authorizeExecutorDaemonControlCall(db, control, async tx => {
      const scope = await consumeSessionActionAuthority(tx, entry)
      if (!scope || scope.connectionEpoch !== input.connectionEpoch
        || executorCommandDigest(executorCodingSessionResultScope(scope)) !== input.selectionDigest) throw denied()
      return { commandId: scope.commandId, selectionDigest: input.selectionDigest, phase: input.phase,
        requestNonce: input.requestNonce, requestDigest: executorCommandDigest(payload),
        purpose: scope.purpose, connectionEpoch: scope.connectionEpoch,
          authorizationRevision: scope.authorizationRevision,
        validUntil: new Date(Math.min(Date.now() + 5_000,
          Date.parse(scope.expiresAt))).toISOString(), authority: scope }
    })
  }
  if (input.kind === 'view') {
    const entries = await prepareSessionViewLeases(db, input.executorId, admission)
    return authorizeExecutorDaemonControlCall(db, control, async tx => {
      for (const entry of entries) {
        const request = await consumeSessionViewLease(tx, entry)
        const scope = request?.codingSessionAuthority
        if (!scope || scope.commandId !== input.commandId || scope.connectionEpoch !== input.connectionEpoch
          || executorCommandDigest(executorCodingSessionResultScope(scope)) !== input.selectionDigest) continue
        return { commandId: scope.commandId, selectionDigest: input.selectionDigest, phase: input.phase,
          requestNonce: input.requestNonce, requestDigest: executorCommandDigest(payload),
          purpose: scope.purpose, connectionEpoch: scope.connectionEpoch,
            authorizationRevision: scope.authorizationRevision,
          validUntil: new Date(Math.min(Date.now() + 5_000,
            Date.parse(scope.expiresAt))).toISOString(), authority: scope }
      }
      throw denied()
    })
  }
  // View/action use their owning persisted requester origin. No command fallback can authorize them.
  if (input.kind !== 'command' || !admission) throw denied()
  const original = await db.executorCommand.findFirst({ where: { id: input.commandId,
    binding: { executorId: input.executorId } }, select: { humanAuthority: true } })
  const source = AuthorizedActionContextSchema.safeParse(original?.humanAuthority)
  if (!source.success) throw denied()
  const fresh = await prepareActorHumanAuthority(admission, source.data, { fresh: true })
  if (!fresh.actorContext) throw denied()
  return authorizeExecutorDaemonControlCall(db, control, async tx => {
    const command = await tx.executorCommand.findFirst({ where: { id: input.commandId,
      binding: { executorId: input.executorId }, cancelRequestedAt: null,
      payloadExpiresAt: { gt: new Date() }, acceptedAt: { not: null },
      state: { in: ['accepted', 'started', 'unknown_outcome', 'result_acknowledged'] } } })
    if (!command?.deliveryPayloadCiphertext
      || !matchesActorAuthorityReference(command.humanAuthority, source.data)) throw denied()
    await assertExecutorCommandBindingCurrent(tx, command.bindingId, { actorContext: fresh.actorContext })
    const body = decryptExecutorCommandJson(encryption, command.deliveryPayloadCiphertext)
    const scope = await verifyExecutorSessionCommandAuthority(tx, command.bindingId, command.id,
      body, fresh.actorContext)
    if (!scope || scope.connectionEpoch !== input.connectionEpoch
      || executorCommandDigest(executorCodingSessionResultScope(scope)) !== input.selectionDigest) throw denied()
    return { commandId: command.id, selectionDigest: input.selectionDigest, phase: input.phase,
      requestNonce: input.requestNonce, requestDigest: executorCommandDigest(payload),
      purpose: scope.purpose, connectionEpoch: scope.connectionEpoch,
        authorizationRevision: scope.authorizationRevision,
      validUntil: new Date(Math.min(Date.now() + 5_000, command.payloadExpiresAt!.getTime())).toISOString(),
      authority: { ...scope, issuedAt: new Date().toISOString(),
        expiresAt: new Date(Math.min(Date.now() + 30_000, command.payloadExpiresAt!.getTime())).toISOString() } }
  })
}
