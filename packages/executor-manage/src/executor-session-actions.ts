import { createHash } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'
import { captureSavedActorAuthority, prepareSavedActorAuthority,
  type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { ExecutorSessionActionSchema, ExecutorSessionConversationSchema,
  type AuthorizedActionContext, type ExecutorSessionActionBody,
  type ExecutorSessionActionReceipt } from '@nessie/schemas'

import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { requireHostSession, sessionNotFound, type HostSessionId } from './executor-session-access.js'
import {
  SESSION_ANSWER_TTL_MS, answerWithoutSecret, openSessionAnswerSecret, requireAnswerableRequest,
  sealSessionAnswerSecret,
} from './executor-session-answers.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'

const refused = () => new ExecutorError(EXECUTOR_ERROR_CODES.STATE_TRANSITION_INVALID, 'Session input is unavailable.')
const alreadyAnswered = () => new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_REQUEST_ALREADY_ANSWERED,
  'This request already has an answer on its way.')
const INPUT_TTL_MS = 60_000
const SNAPSHOT_FRESH_MS = 30_000

/** What a stored action holds: the body, with a secret answer's value removed (it is sealed apart). */
const storedBody = (body: ExecutorSessionActionBody) =>
  body.answer ? { ...body, answer: answerWithoutSecret(body.answer) } : body

/**
 * Human input is admitted against fresh viewer capabilities, never a shared-output grant.
 *
 * Input and interrupts need a snapshot from the last thirty seconds and live a
 * minute. An answer is checked against the latest stored conversation — the
 * request must be pending and answerable there — needs the computer online
 * but not a fresh snapshot, and lives ten minutes. One answer per request may
 * be open at a time.
 */
export const requestExecutorSessionAction = async (
  prisma: PrismaClient, encryption: EncryptionKeyRingInput, actor: AuthorizedActionContext,
  input: HostSessionId, body: ExecutorSessionActionBody, now = new Date(),
) => {
  const { row } = await requireHostSession(prisma, actor, input)
  const userId = actor.actor.actorId
  const teamId = actor.tenant.teamId
  if (row.executor.pairingOwnerUserId !== userId || !teamId) throw sessionNotFound()
  // A secret never enters the fingerprint: a hash of a short secret is the secret.
  const fingerprint = createHash('sha256').update(JSON.stringify([input, storedBody(body)])).digest('hex')
  const prior = await prisma.executorSessionAction.findUnique({ where: { id: body.id } })
  if (prior) {
    if (prior.userId !== userId || prior.fingerprint !== fingerprint) throw refused()
    return { id: prior.id, state: prior.state, code: prior.code }
  }
  const answering = body.kind === 'answer' && body.answer
  const fresh = row.capturedAt && row.capturedAt.getTime() >= now.getTime() - SNAPSHOT_FRESH_MS
  if ((!answering && !fresh) || !row.conversationCiphertext || row.executor.status !== 'online') throw refused()
  const conversation = ExecutorSessionConversationSchema.parse(
    decryptExecutorCommandJson(encryption, row.conversationCiphertext),
  )
  if (answering) requireAnswerableRequest(conversation, answering)
  else if (body.kind === 'interrupt' ? !conversation.canInterrupt : conversation.sendMode !== body.kind) throw refused()
  return prisma.$transaction(async (tx) => {
    const scope = { organizationId: actor.tenant.organizationId, teamId, userId }
    const authority = await captureSavedActorAuthority(tx, scope, actor)
    if (authority.decision.status !== 'allowed' || !authority.origin) throw refused()
    if (await tx.executorSessionAction.count({ where: { ...input, state: 'pending' } }) >= 8) throw refused()
    const expiresAt = new Date(now.getTime() + (answering ? SESSION_ANSWER_TTL_MS : INPUT_TTL_MS))
    const payload = { sessionId: input.sessionId, ownerKey: row.ownerKey, ...storedBody(body),
      expiresAt: expiresAt.toISOString() }
    const secret = answering && answering.secret !== undefined
      ? sealSessionAnswerSecret(encryption, answering.secret) : null
    // The partial unique index on (executor, session, request) refuses a second open answer here.
    await tx.executorSessionAction.createMany({ data: [{ id: body.id, ...input, ...scope,
      kind: body.kind, origin: authority.origin, fingerprint, expiresAt,
      ...(answering ? { requestId: answering.requestId } : {}), ...(secret ?? {}),
      payloadCiphertext: encryptExecutorCommandJson(encryption, payload) }], skipDuplicates: true })
    const result = await tx.executorSessionAction.findUnique({ where: { id: body.id } })
    if (!result) throw answering ? alreadyAnswered() : refused()
    if (result.userId !== userId || result.fingerprint !== fingerprint) throw refused()
    return { id: result.id, state: result.state, code: result.code }
  })
}

export const readExecutorSessionAction = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId, id: string, now = new Date(),
) => {
  const { row } = await requireHostSession(prisma, actor, input)
  if (row.executor.pairingOwnerUserId !== actor.actor.actorId) throw sessionNotFound()
  const result = await prisma.executorSessionAction.findFirst({
    where: { ...input, id, userId: actor.actor.actorId },
    select: { state: true, code: true, expiresAt: true },
  })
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

const ERASED = { payloadCiphertext: null, sealedSecret: null, secretKeyVersion: null }

/**
 * Settle receipts and expiries, then offer what is still pending. A secret
 * answer is offered once: the transaction that hands it over erases its
 * sealed value and payload, so no later exchange — and no read route — can
 * see it again. It stays `pending` until the executor's receipt or its expiry.
 */
export const exchangeSessionActions = async (
  tx: Prisma.TransactionClient, executorId: string, encryption: EncryptionKeyRingInput,
  prepared: Awaited<ReturnType<typeof prepareSessionActions>>, receipts: ExecutorSessionActionReceipt[], now: Date,
) => {
  for (const receipt of receipts) await tx.executorSessionAction.updateMany({
    where: { executorId, id: receipt.id, state: 'pending' },
    data: { state: receipt.state, code: receipt.code, ...ERASED },
  })
  await tx.executorSessionAction.updateMany({ where: { executorId, expiresAt: { lte: now }, state: 'pending' },
    data: { state: 'expired', ...ERASED } })
  const offers = []
  const handedOver: string[] = []
  for (const { action, authority } of prepared) {
    const current = await tx.executorSessionAction.findUnique({ where: { id: action.id } })
    if (!current || current.state !== 'pending' || current.expiresAt <= now || !current.payloadCiphertext) continue
    if ((await authority.consume(tx, current.origin)).status !== 'allowed' || !authority.actorContext) continue
    try {
      const { row } = await requireHostSession(tx, authority.actorContext,
        { executorId, sessionId: current.sessionId })
      if (row.executor.pairingOwnerUserId !== current.userId) continue
      const payload = decryptExecutorCommandJson(encryption, current.payloadCiphertext)
      if (current.sealedSecret) {
        const value = openSessionAnswerSecret(encryption, current.sealedSecret)
        payload.answer = { ...(payload.answer as object), secret: value }
        handedOver.push(current.id)
      }
      offers.push(ExecutorSessionActionSchema.parse(payload))
    } catch (error) { if (!(error instanceof ExecutorError)) throw error }
  }
  if (handedOver.length) {
    await tx.executorSessionAction.updateMany({ where: { id: { in: handedOver } }, data: ERASED })
  }
  // History belongs on the computer; receipts have a bounded reconciliation lifetime here.
  await tx.executorSessionAction.deleteMany({ where: { executorId,
    expiresAt: { lt: new Date(now.getTime() - 86_400_000) } } })
  return offers
}
