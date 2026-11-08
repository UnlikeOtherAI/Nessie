import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { decryptExecutorCommandJson, executorCommandDigest } from './executor-command-codec.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner,
  type PreparedExecutorPrivateSessionOwner } from './executor-private-session-owner.js'
import { executorCodingSessionOwnerKey, reviewedCodingSessionsServer } from './executor-coding-session-owner.js'
import { createHash } from 'node:crypto'
import { ExecutorManagedSessionEvidenceSchema, executorManagedSessionEvidenceInput } from '@nessie/schemas'

type Prepared = { commandId: string; actor: AuthorizedActionContext; owner: PreparedExecutorPrivateSessionOwner }
const record = (value: unknown): value is Record<string, unknown> => Boolean(value)
  && typeof value === 'object' && !Array.isArray(value)

/** Signature admission precedes this read. External human admission happens before daemon effect locks. */
export const prepareExecutorSessionStartAdmission = async (
  db: PrismaClient, executorId: string, commandId: string, admission?: HumanAuthorityAdmission,
): Promise<Prepared | null> => {
  const command = await db.executorCommand.findFirst({ where: { id: commandId, binding: { executorId } },
    select: { humanAuthority: true } })
  const source = AuthorizedActionContextSchema.safeParse(command?.humanAuthority)
  if (!source.success || !admission) return null
  const current = await prepareActorHumanAuthority(admission, source.data, { fresh: true })
  if (!current.actorContext) return null
  const owner = await prepareExecutorPrivateSessionOwner(db, current.actorContext, executorId)
  return owner ? { commandId, actor: current.actorContext, owner } : null
}

/** Only an accepted owner-specific start associates a new managed session. Inventory never calls this. */
export const admitExecutorSessionStart = async (
  tx: Prisma.TransactionClient, encryption: EncryptionKeyRingInput, executorId: string,
  commandId: string, result: Record<string, unknown>, prepared: Prepared | null | undefined,
): Promise<void> => {
  if (!prepared || prepared.commandId !== commandId || result.success !== true) return
  const original = await consumeExecutorPrivateSessionOwner(tx, prepared.actor, executorId, prepared.owner)
  if (!original?.generationId) return
  const command = await tx.executorCommand.findFirst({ where: { id: commandId, cancelRequestedAt: null,
    state: 'result_acknowledged', binding: { executorId, originalOwnerGeneration: original.generationId } },
  include: { binding: { include: { capabilityRevision: true } } } })
  if (!command?.deliveryPayloadCiphertext || command.binding.operationKey !== 'mcp.call') return
  const payload = decryptExecutorCommandJson(encryption, command.deliveryPayloadCiphertext)
  const args = payload.args, owner = payload.owner
  if (!record(args) || !record(owner) || owner.actorUserId !== original.userId || typeof owner.agentId !== 'string'
    || args.server !== reviewedCodingSessionsServer(command.binding.capabilityRevision.descriptor)
    || args.tool !== 'session_start') return
  const ownerKey = executorCodingSessionOwnerKey(executorId, { actorUserId: original.userId, agentId: owner.agentId,
    ...(typeof owner.contextId === 'string' ? { contextId: owner.contextId } : {}) })
  if (command.binding.codingSessionOwnerKey !== ownerKey) return
  const text = Array.isArray(result.content) && record(result.content[0]) ? result.content[0].text : null
  if (typeof text !== 'string') return
  let body: unknown
  try { body = JSON.parse(text) } catch { return }
  if (!record(body) || typeof body.sessionId !== 'string'
    || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(body.sessionId)) return
  const proof = ExecutorManagedSessionEvidenceSchema.safeParse(body.startEvidence)
  if (!proof.success || proof.data.sessionId !== body.sessionId || proof.data.executorId !== executorId
    || proof.data.originalOwnerGeneration !== original.generationId || proof.data.ownerKey !== ownerKey
    || proof.data.startCommandId !== commandId || body.startPhase !== 'request_and_host_created') return
  const evidenceDigest = createHash('sha256').update(executorManagedSessionEvidenceInput(proof.data)).digest('hex')
  if (proof.data.evidenceDigest !== evidenceDigest) return
  const accepted = { executorId, sessionId: body.sessionId, ownerKey, generationId: original.generationId,
    commandId, evidenceDigest }
  const previous = await tx.executorPrivateSessionAdmission.findFirst({ where: { OR: [
    { commandId }, { executorId, sessionId: body.sessionId },
  ] } })
  const matches = (row: typeof previous) => row && row.executorId === accepted.executorId
    && row.sessionId === accepted.sessionId && row.commandId === accepted.commandId
    && row.generationId === accepted.generationId && row.ownerKey === accepted.ownerKey
    && row.evidenceDigest === accepted.evidenceDigest
  if (previous) {
    if (!matches(previous)) throw new Error('EXECUTOR_SESSION_ADMISSION_CONFLICT')
    return
  }
  // A native/legacy session already reported without accepted start evidence is never adopted.
  const existing = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: {
    executorId, sessionId: body.sessionId,
  } }, select: { firstObservedAt: true } })
  if (existing && (!existing.firstObservedAt || existing.firstObservedAt < command.createdAt)) return
  await tx.executorPrivateSessionAdmission.createMany({ data: [accepted], skipDuplicates: true })
  const committed = await tx.executorPrivateSessionAdmission.findUnique({ where: { commandId } })
  if (!matches(committed)) throw new Error('EXECUTOR_SESSION_ADMISSION_CONFLICT')
}

export type PreparedExecutorSessionStartAdmission = Prepared
