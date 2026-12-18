import { memberCanUseTeamSection } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { prepareSavedActorAuthority, type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { T3LocalOrganizeRequestSchema, T3LocalSnapshotSchema, t3LocalSnapshotContents,
  type T3SessionsReport, type T3ThreadOrganizeResult } from '@nessie/schemas'
import { z } from 'zod'
import { decryptExecutorCommandJson, encryptExecutorCommandJson, executorCommandDigest } from './executor-command-codec.js'
import type { requireDaemonExecutor } from './executor-daemon-proof.js'
import { physicalT3OrganizePolicy } from './t3-session/dev-thread-organize.js'

type Machine = Awaited<ReturnType<typeof requireDaemonExecutor>>
type Feed = NonNullable<Machine['t3SessionFeed']>
const storedRequest = z.object({ command: T3LocalOrganizeRequestSchema, origin: z.unknown() })
function read(encryption: EncryptionKeyRingInput, ciphertext: string) {
  try { return storedRequest.safeParse(decryptExecutorCommandJson(encryption, ciphertext)).data }
  catch { return undefined }
}

export const clearT3Organize = {
  organizeId: null, organizeExpiresAt: null, organizeRequest: null, organizeResult: null,
}
export const cancelT3OrganizeTurns = (db: Prisma.TransactionClient, executorId: string) =>
  db.executorT3OrganizeTurn.updateMany({ where: { executorId, cancelled: false }, data: { cancelled: true } })

async function recordReceipt(tx: Prisma.TransactionClient, feed: Feed, result: T3ThreadOrganizeResult,
  encryption: EncryptionKeyRingInput, now: Date) {
  const row = T3LocalSnapshotSchema.shape.rows.element.strip().safeParse(result.row).data
  const unchanged = { result, digest: feed.digest }
  if (!row || !feed.ciphertext) return unchanged
  let payload: ReturnType<typeof decryptExecutorCommandJson>
  try { payload = decryptExecutorCommandJson(encryption, feed.ciphertext) } catch { return unchanged }
  const snapshot = T3LocalSnapshotSchema.safeParse(payload.snapshot).data
  if (payload.key !== feed.key || !snapshot?.rows.some(candidate => candidate.id === row.id)) return unchanged
  const observedAt = result.ok ? result.observedAt : undefined
  const prior = snapshot.observedAt
  const newest = observedAt && (!prior || Date.parse(observedAt) > Date.parse(prior)) ? observedAt : prior
  const next = { ...snapshot, observedAt: newest,
    rows: snapshot.rows.map(candidate => candidate.id === row.id ? row : candidate) }
  const digest = executorCommandDigest(t3LocalSnapshotContents(next))
  const saved = await tx.executorT3SessionFeed.update({ where: { executorId: feed.executorId }, data: {
    snapshotSequence: { increment: 1 }, digest, snapshotRefreshedAt: now,
    ciphertext: encryptExecutorCommandJson(encryption, { key: feed.key, snapshot: next }),
  }, select: { snapshotSequence: true } })
  return { result: { ...result, snapshotSequence: saved.snapshotSequence.toString() }, digest }
}

export async function prepareT3OrganizeDelivery(prisma: PrismaClient, machine: Machine, now: Date,
  encryption?: EncryptionKeyRingInput, admission?: HumanAuthorityAdmission) {
  const feed = machine.t3SessionFeed
  if (!encryption || !feed?.organizeRequest || !feed.organizeExpiresAt || feed.organizeExpiresAt <= now
    || feed.organizeResult) return undefined
  const request = read(encryption, feed.organizeRequest)
  if (!request || request.command.id !== feed.organizeId) return undefined
  const { organizationId } = machine
  const standing = await prepareSavedActorAuthority(prisma, {
    organizationId, teamId: feed.teamId, userId: feed.ownerId, origin: request.origin,
  }, admission, undefined, { fresh: true })
  return { requestId: request.command.id, standing }
}

export async function deliverT3Organize(tx: Prisma.TransactionClient, machine: Machine, feed: Feed,
  report: T3SessionsReport | undefined, allowed: boolean, now: Date, encryption?: EncryptionKeyRingInput,
  prepared?: Awaited<ReturnType<typeof prepareT3OrganizeDelivery>>) {
  if (!feed.organizeId) return undefined
  const where = { executorId: machine.id }
  if (!feed.organizeExpiresAt || feed.organizeExpiresAt <= now) {
    await tx.executorT3SessionFeed.update({ where, data: clearT3Organize })
    return undefined
  }
  if (!encryption || !feed.organizeRequest || feed.organizeResult) return undefined
  const request = read(encryption, feed.organizeRequest)
  const command = request?.command
  const finish = async (result: T3ThreadOrganizeResult) => {
    await tx.executorT3SessionFeed.update({ where, data: {
      organizeResult: encryptExecutorCommandJson(encryption, result), organizeRequest: null,
    } })
  }
  if (!command || command.id !== feed.organizeId) { await finish({ ok: false, code: 'gone' }); return undefined }
  // A valid receipt can arrive with the same wall-clock timestamp as the snapshot.
  const receipt = report?.key === feed.key ? report.organized : undefined
  if (receipt?.id === command.id && (!receipt.result.row || receipt.result.row.id === command.threadId)) {
    const recorded = await recordReceipt(tx, feed, receipt.result, encryption, now)
    await finish(recorded.result)
    return { receipt: true as const, digest: recorded.digest }
  }
  if (allowed && prepared?.requestId !== command.id) return undefined
  const standing = prepared && await prepared.standing.consume(tx, request?.origin)
  if (!allowed || standing?.status !== 'allowed'
    || !await memberCanUseTeamSection(tx, feed.teamId, feed.ownerId, 'dev')) {
    await finish({ ok: false, code: 'denied' })
    return undefined
  }
  const { links } = await physicalT3OrganizePolicy(tx, { executorId: machine.id,
    environmentId: command.environmentId, threadId: command.threadId, connectHost: machine.t3ConnectHost },
  { lock: true })
  if (links.length) { await finish({ ok: false, code: 'denied' }); return undefined }
  await tx.executorT3OrganizeTurn.updateMany({
    where: { id: command.id, executorId: machine.id, cancelled: false, sentAt: null }, data: { sentAt: now },
  })
  return { command: { ...command, remainingMs: Math.min(45_000, +feed.organizeExpiresAt - +now) } }
}
