import type { PrismaClient, Prisma } from '@prisma/client'
import { captureSavedActorAuthority, keyedDigest, keyedDigestMatches, prepareSavedActorAuthority,
  type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { ExecutorSessionActionSchema, ExecutorSessionConversationSchema,
  ExecutorCodingSessionAuthoritySchema, canonicalExecutorJson, executorCodingSessionResultScope,
  type AuthorizedActionContext, type ExecutorSessionActionBody,
  type ExecutorSessionActionReceipt } from '@nessie/schemas'

import { decryptExecutorCommandJson, encryptExecutorCommandJson } from './executor-command-codec.js'
import { requireHostSession, sessionNotFound, type HostSessionId } from './executor-session-access.js'
import {
  SESSION_ANSWER_TTL_MS, openSessionAnswer, requireAnswerableRequest, sealSessionAnswer, splitSessionAnswer,
} from './executor-session-answers.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { devSessionInputPaused } from './dev-session-slots.js'
import { devPauseManagerCurrent } from './dev-machines.js'
import { managedSessionActionScope, sessionSurfaceAuthority } from './executor-session-view-authority.js'

const refused = () => new ExecutorError(EXECUTOR_ERROR_CODES.STATE_TRANSITION_INVALID, 'Session input is unavailable.')
const alreadyAnswered = () => new ExecutorError(EXECUTOR_ERROR_CODES.SESSION_REQUEST_ALREADY_ANSWERED,
  'This request already has an answer on its way.')
const INPUT_TTL_MS = 60_000
const SNAPSHOT_FRESH_MS = 30_000
const FINGERPRINT_PURPOSE = 'executor.session-action'

/**
 * What identifies one action's body, to tell the same action sent again from
 * a different one under the same id: a keyed digest, so nothing typed — a
 * message, an answer — can be recovered from it by guessing. A secret
 * request's value never enters it at all.
 */
const fingerprintSource = (input: HostSessionId, body: ExecutorSessionActionBody) => {
  if (!body.answer) return JSON.stringify([input, body])
  const answer = Object.fromEntries(Object.entries(body.answer).filter(([key]) => key !== 'secret'))
  return JSON.stringify([input, { ...body, answer }])
}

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
  const { row, canInteract } = await requireHostSession(prisma, actor, input)
  const userId = actor.actor.actorId
  const teamId = actor.tenant.teamId
  if (!canInteract || !teamId) throw sessionNotFound()
  const source = fingerprintSource(input, body)
  const sameAction = (prior: { userId: string; fingerprint: string }) =>
    prior.userId === userId && keyedDigestMatches(encryption, FINGERPRINT_PURPOSE, source, prior.fingerprint)
  const prior = await prisma.executorSessionAction.findUnique({ where: { id: body.id } })
  if (prior) {
    if (!sameAction(prior)) throw refused()
    return { id: prior.id, state: prior.state, code: prior.code }
  }
  const answering = body.kind === 'answer' && body.answer
  const fresh = row.capturedAt && row.capturedAt.getTime() >= now.getTime() - SNAPSHOT_FRESH_MS
  if ((!answering && !fresh) || !row.conversationCiphertext || row.executor.status !== 'online') throw refused()
  const conversation = ExecutorSessionConversationSchema.parse(
    decryptExecutorCommandJson(encryption, row.conversationCiphertext),
  )
  // What is secret — a secret request's value, a masked question's answers — is sealed apart.
  const split = answering ? splitSessionAnswer(requireAnswerableRequest(conversation, answering), answering) : null
  if (!answering && (body.kind === 'interrupt' ? !conversation.canInterrupt : conversation.sendMode !== body.kind)) {
    throw refused()
  }
  return prisma.$transaction(async (tx) => {
    if (!(await requireHostSession(tx, actor, input)).canInteract) throw sessionNotFound()
    if (body.kind !== 'interrupt' && await devSessionInputPaused(tx, input.executorId, input.sessionId, now)) throw refused()
    const scope = { organizationId: actor.tenant.organizationId, teamId, userId }
    const authority = await captureSavedActorAuthority(tx, scope, actor)
    if (authority.decision.status !== 'allowed' || !authority.origin) throw refused()
    if (await tx.executorSessionAction.count({ where: { ...input, state: 'pending' } }) >= 8) throw refused()
    const expiresAt = new Date(now.getTime() + (answering ? SESSION_ANSWER_TTL_MS : INPUT_TTL_MS))
    const sessionAuthority = await sessionSurfaceAuthority(tx, actor, input, 'session_user_action', body.id)
    const payload = { sessionId: input.sessionId, ownerKey: row.ownerKey, ...body,
      ...(split ? { answer: split.stored } : {}), expiresAt: expiresAt.toISOString() }
    const sealed = split?.sealed ? sealSessionAnswer(encryption, split.sealed) : null
    // The partial unique index on (executor, session, request) refuses a second open answer here.
    await tx.executorSessionAction.createMany({ data: [{ id: body.id, ...input, ...scope,
      kind: body.kind, origin: authority.origin, ...(sessionAuthority ? { sessionAuthority } : {}),
      fingerprint: keyedDigest(encryption, FINGERPRINT_PURPOSE, source),
      expiresAt, ...(answering ? { requestId: answering.requestId } : {}), ...(sealed ?? {}),
      payloadCiphertext: encryptExecutorCommandJson(encryption, payload) }], skipDuplicates: true })
    const result = await tx.executorSessionAction.findUnique({ where: { id: body.id } })
    if (!result) throw answering ? alreadyAnswered() : refused()
    if (!sameAction(result)) throw refused()
    return { id: result.id, state: result.state, code: result.code }
  })
}

export const readExecutorSessionAction = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: HostSessionId, id: string, now = new Date(),
) => {
  if (!(await requireHostSession(prisma, actor, input)).canInteract) throw sessionNotFound()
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

export const consumeSessionActionAuthority = async (
  tx: Prisma.TransactionClient, entry: Awaited<ReturnType<typeof prepareSessionActions>>[number],
) => {
  const current = await tx.executorSessionAction.findUnique({ where: { id: entry.action.id } })
  if (!current || current.state !== 'pending' || current.expiresAt <= new Date()
    || !entry.authority.actorContext || (await entry.authority.consume(tx, current.origin)).status !== 'allowed') return null
  const target = { executorId: current.executorId, sessionId: current.sessionId }
  let scope
  if (current.kind === 'dev_pause_interrupt') {
    if (!await devPauseManagerCurrent(tx, entry.authority.actorContext, current, new Date())) return null
    const session = await tx.executorHostSession.findUnique({ where: { executorId_sessionId: target } })
    if (!session) return null
    scope = await managedSessionActionScope(tx, target, session.ownerKey, 'session_user_action', current.id)
  } else scope = await sessionSurfaceAuthority(tx, entry.authority.actorContext, target, 'session_user_action', current.id)
  if (!scope) return null
  const original = ExecutorCodingSessionAuthoritySchema.safeParse(current.sessionAuthority)
  if (!original.success || canonicalExecutorJson(executorCodingSessionResultScope(original.data))
    !== canonicalExecutorJson(executorCodingSessionResultScope(scope))) return null
  scope.expiresAt = new Date(Math.min(Date.parse(scope.expiresAt), current.expiresAt.getTime())).toISOString()
  return scope
}

/**
 * Settle receipts and expiries, then offer what is still pending. An answer
 * with anything sealed is offered once: the transaction that hands it over erases its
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
      const payload = decryptExecutorCommandJson(encryption, current.payloadCiphertext)
      if (current.kind === 'dev_pause_interrupt') {
        if (!await devPauseManagerCurrent(tx, authority.actorContext, current, now)
          || payload.kind !== 'interrupt' || payload.id !== current.id || payload.sessionId !== current.sessionId) continue
      } else {
        const { row, canInteract } = await requireHostSession(tx, authority.actorContext,
          { executorId, sessionId: current.sessionId })
        if (!canInteract || row.executor.pairingOwnerUserId !== current.userId) continue
        if (current.kind !== 'interrupt' && await devSessionInputPaused(tx, executorId, current.sessionId, now)) continue
      }
      const scope = await consumeSessionActionAuthority(tx, { action, authority })
      if (current.sessionAuthority !== null && !scope) continue
      if (scope) payload.codingSessionAuthority = scope
      if (current.sealedSecret) {
        payload.answer = openSessionAnswer(encryption, payload.answer as Record<string, unknown>, current.sealedSecret)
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

const SWEEP_BATCH = 200

/**
 * An answer's lifetime, kept whether or not its computer ever reports again
 * (docs/executor-protocol/live-sessions.md → "Answers"): an action past its
 * expiry is expired, and an expired or settled one keeps nothing sealed and
 * no payload. The exchange does the same for the executor it serves; this is
 * for the computer that never comes back. Run under `withSweepLock` by the
 * worker; a bounded batch per pass, oldest first, and the next pass takes the rest.
 */
export const expireSessionActionSecrets = async (prisma: PrismaClient, now = new Date()): Promise<number> => {
  const due = await prisma.executorSessionAction.findMany({
    where: { AND: [
      { OR: [{ sealedSecret: { not: null } }, { payloadCiphertext: { not: null } }] },
      { OR: [{ state: { not: 'pending' } }, { expiresAt: { lte: now } }] },
    ] },
    select: { id: true }, orderBy: { expiresAt: 'asc' }, take: SWEEP_BATCH,
  })
  if (!due.length) return 0
  const ids = due.map((row) => row.id)
  const expired = await prisma.executorSessionAction.updateMany({
    where: { id: { in: ids }, state: 'pending', expiresAt: { lte: now } }, data: { state: 'expired', ...ERASED },
  })
  const settled = await prisma.executorSessionAction.updateMany({
    where: { id: { in: ids }, state: { not: 'pending' } }, data: ERASED,
  })
  return expired.count + settled.count
}
