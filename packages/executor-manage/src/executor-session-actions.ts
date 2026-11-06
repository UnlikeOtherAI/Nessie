import { createHash } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import { captureSavedActorAuthority, prepareSavedActorAuthority,
  type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { ExecutorSessionActionSchema, ExecutorSessionConversationSchema,
  type AuthorizedActionContext, type ExecutorSessionActionBody,
  type ExecutorSessionActionReceipt } from '@nessie/schemas'

import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { requireHostSession, sessionNotFound, type HostSessionId } from './executor-session-access.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'

const refused = () => new ExecutorError(EXECUTOR_ERROR_CODES.STATE_TRANSITION_INVALID, 'Session input is unavailable.')

/** Human input is admitted against fresh viewer capabilities, never a shared-output grant. */
export const requestExecutorSessionAction = async (
  prisma: PrismaClient, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  input: HostSessionId, body: ExecutorSessionActionBody, now = new Date(),
) => {
  const { row } = await requireHostSession(prisma, actor, input)
  const userId = actor.actor.actorId
  const teamId = actor.tenant.teamId
  if (row.executor.pairingOwnerUserId !== userId || !teamId) throw sessionNotFound()
  const fingerprint = createHash('sha256').update(JSON.stringify([input, body])).digest('hex')
  const prior = await prisma.executorSessionAction.findUnique({ where: { id: body.id } })
  if (prior) {
    if (prior.userId !== userId || prior.fingerprint !== fingerprint) throw refused()
    return { id: prior.id, state: prior.state, code: prior.code }
  }
  if (!row.capturedAt || row.capturedAt.getTime() < now.getTime() - 30_000
    || !row.conversationCiphertext || row.executor.status !== 'online') throw refused()
  const conversation = ExecutorSessionConversationSchema.parse(
    decryptExecutorCommandJson(encryption, row.conversationCiphertext),
  )
  if (body.kind === 'interrupt' ? !conversation.canInterrupt : conversation.sendMode !== body.kind) throw refused()
  return prisma.$transaction(async (tx) => {
    const scope = { organizationId: actor.tenant.organizationId, teamId, userId }
    const authority = await captureSavedActorAuthority(tx, scope, actor)
    if (authority.decision.status !== 'allowed' || !authority.origin) throw refused()
    if (await tx.executorSessionAction.count({ where: { ...input, state: 'pending' } }) >= 8) throw refused()
    const expiresAt = new Date(now.getTime() + 60_000)
    const payload = { sessionId: input.sessionId, ownerKey: row.ownerKey, ...body, expiresAt: expiresAt.toISOString() }
    await tx.executorSessionAction.createMany({ data: [{ id: body.id, ...input, ...scope,
      kind: body.kind, origin: authority.origin, fingerprint, expiresAt,
      payloadCiphertext: encryptExecutorCommandJson(encryption, payload) }], skipDuplicates: true })
    const result = await tx.executorSessionAction.findUniqueOrThrow({ where: { id: body.id } })
    if (result.userId !== userId || result.fingerprint !== fingerprint) throw refused()
    return { id: result.id, state: result.state, code: result.code }
  })
}

export const readExecutorSessionAction = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId, id: string, now = new Date(),
) => {
  const { row } = await requireHostSession(prisma, actor, input)
  if (row.executor.pairingOwnerUserId !== actor.actor.actorId) throw sessionNotFound()
  const result = await prisma.executorSessionAction.findFirst({ where: { ...input, id, userId: actor.actor.actorId } })
  if (!result) throw sessionNotFound()
  return { id, state: result.state === 'pending' && result.expiresAt <= now ? 'expired' : result.state, code: result.code }
}

/** Prepare external authority before the connection transaction; consume it again under its locks. */
export const prepareSessionActions = async (
  prisma: PrismaClient, executorId: string, admission: HumanAuthorityAdmission | undefined, now: Date,
) => Promise.all((await prisma.executorSessionAction.findMany({
  where: { executorId, state: 'pending', expiresAt: { gt: now } }, orderBy: { createdAt: 'asc' }, take: 8,
})).map(async (action) => ({ action, authority: await prepareSavedActorAuthority(prisma, {
  organizationId: action.organizationId, teamId: action.teamId, userId: action.userId, origin: action.origin,
}, admission, undefined, { fresh: true }) })))

export const exchangeSessionActions = async (
  tx: Prisma.TransactionClient, executorId: string, encryption: EncryptionKeyRingInput,
  prepared: Awaited<ReturnType<typeof prepareSessionActions>>, receipts: ExecutorSessionActionReceipt[], now: Date,
) => {
  for (const receipt of receipts) await tx.executorSessionAction.updateMany({
    where: { executorId, id: receipt.id, state: 'pending' },
    data: { state: receipt.state, code: receipt.code, payloadCiphertext: null },
  })
  await tx.executorSessionAction.updateMany({ where: { executorId, expiresAt: { lte: now }, state: 'pending' },
    data: { state: 'expired', payloadCiphertext: null } })
  const offers = []
  for (const { action, authority } of prepared) {
    const current = await tx.executorSessionAction.findUnique({ where: { id: action.id } })
    if (!current || current.state !== 'pending' || current.expiresAt <= now || !current.payloadCiphertext) continue
    if ((await authority.consume(tx, current.origin)).status !== 'allowed' || !authority.actorContext) continue
    try {
      const { row } = await requireHostSession(tx, authority.actorContext,
        { executorId, sessionId: current.sessionId })
      if (row.executor.pairingOwnerUserId !== current.userId) continue
      offers.push(ExecutorSessionActionSchema.parse(decryptExecutorCommandJson(encryption, current.payloadCiphertext)))
    } catch (error) { if (!(error instanceof ExecutorError)) throw error }
  }
  // History belongs on the computer; receipts have a bounded reconciliation lifetime here.
  await tx.executorSessionAction.deleteMany({ where: { executorId,
    expiresAt: { lt: new Date(now.getTime() - 86_400_000) } } })
  return offers
}
