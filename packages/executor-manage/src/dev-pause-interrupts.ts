import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, EXISTING_CODING_SESSION_OWNER_KEY } from '@nessie/schemas'
import { keyedDigest, type EncryptionKeyRingInput } from '@nessie/runtime'
import { encryptExecutorCommandJson } from './executor-command-codec.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { managedSessionActionScope } from './executor-session-view-authority.js'

/** Also run after a signed report: a previously offered start may appear only after Pause commits. */
export const queueDevPauseInterrupts = async (tx: Prisma.TransactionClient, encryption: EncryptionKeyRingInput,
  executorId: string, now: Date) => {
  const machine = await tx.executor.findUnique({ where: { id: executorId }, select: {
    organizationId: true, devPausedBy: true, devPausedAt: true, devPausedUntil: true,
  } })
  if (!machine?.devPausedAt || machine.devPausedUntil && machine.devPausedUntil <= now) return
  const stamp = machine.devPausedBy
  if (!stamp || typeof stamp !== 'object' || Array.isArray(stamp)) return
  const saved = AuthorizedActionContextSchema.safeParse(stamp.origin)
  if (!saved.success || saved.data.actor.actorType !== 'user' || !saved.data.tenant.teamId) return
  const sessions = await tx.executorHostSession.findMany({ where: { executorId, status: { in: ['working', 'starting'] },
    ownerKey: { not: EXISTING_CODING_SESSION_OWNER_KEY }, actions: { none: {
      kind: 'dev_pause_interrupt', createdAt: machine.devPausedAt,
      OR: [{ state: 'accepted' }, { state: 'pending', expiresAt: { gt: now } }],
    } } }, select: { sessionId: true, ownerKey: true } })
  for (const { sessionId, ownerKey } of sessions) {
    const target = { executorId, sessionId }
    const id = randomUUID()
    let sessionAuthority
    try { sessionAuthority = await managedSessionActionScope(tx, target, ownerKey, 'session_user_action', id) }
    catch (error) {
      if (error instanceof ExecutorError && error.code === EXECUTOR_ERROR_CODES.NOT_FOUND) continue
      throw error
    }
    const expiresAt = new Date(now.getTime() + 60_000)
    const payload = { sessionId, ownerKey, id, kind: 'interrupt', expiresAt: expiresAt.toISOString() }
    await tx.executorSessionAction.create({ data: { id, ...target, organizationId: machine.organizationId,
      userId: saved.data.actor.actorId, teamId: saved.data.tenant.teamId, createdAt: machine.devPausedAt, expiresAt,
      kind: 'dev_pause_interrupt', origin: stamp.origin as Prisma.InputJsonValue,
      ...(sessionAuthority ? { sessionAuthority } : {}), fingerprint: keyedDigest(encryption, 'executor.dev-pause', id),
      payloadCiphertext: encryptExecutorCommandJson(encryption, payload) } })
  }
}
