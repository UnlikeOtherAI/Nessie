import { Prisma, type PrismaClient } from '@prisma/client'
import { parseOutreachRenderings, type OutreachRenderingEntry } from '@nessie/db'
import type { HumanAuthorityAdmission, PreparedSavedActorAuthority } from '@nessie/runtime'
import {
  OUTREACH_LIMITS,
  OUTREACH_PACING,
  type OutreachChannel,
  type OutreachPauseReason,
  type OutreachSendJob,
} from '@nessie/schemas'
import {
  claimOutreachRecipients,
  CustomerProviderError,
  currentOutreachSendAuthority,
  finishOutreachBatchIfSettled,
  outreachMessageFor,
  outreachRecipientValues,
  outreachSecondLook,
  outreachWhatsAppRenderingsCurrent,
  pauseOutreachBatch,
  releaseOutreachClaims,
  reviveOutreachBatch,
  settleOutreachRecipient,
  settleStaleOutreachClaims,
  stampOutreachSendKey,
  type OutreachClaim,
} from '@nessie/team-admin'

import { newsletterPauseMs } from '../newsletter/pacing.js'
import { isProviderRefusal, outreachSettlementForAnswer, type OutreachKeyMessage } from './answer.js'
import {
  outreachStanding,
  prepareOutreachAuthority,
  presserMaySend,
  type OutreachEpoch,
  type PrepareOutreachAuthority,
} from './authority.js'
import type { OutreachChannelSend } from './channel-send.js'
import type { OutreachConsentReader } from './consent.js'
import {
  OUTREACH_REFUSALS_IN_A_ROW,
  OUTREACH_SEND_INTERVAL_MS,
  OUTREACH_SEND_WINDOW_MS,
  enqueueOutreachSend,
} from './pacing.js'

/**
 * One `outreach.send` job: one minute's slice of one batch through the
 * channel's own sender, then the next job or the end
 * (docs/standards/outreach.md → "Delivery").
 *
 * The order is claim, second look, send key, send, settle, and each row is
 * settled from its sender's answer before the next is begun, so at most one
 * message's fate is in the air. Nothing here retries a message: a row leaves
 * the slice sent, unknown, failed, skipped, or — only when nothing was offered
 * to a provider — back in `pending` for a later job under a new key. The job
 * may run twice (a lost ack, a lease taken over); the claims make that
 * harmless (horizontal-scaling invariant 3).
 */

export type OutreachSendDeps = {
  prisma: PrismaClient
  /** The transport boundary. The claims and settlements around it are never injected. */
  send: OutreachChannelSend
  readConsent: OutreachConsentReader
  humanAuthorityAdmission?: HumanAuthorityAdmission
  prepareAuthority?: PrepareOutreachAuthority
}

const batchInclude = {
  endpoint: { select: { status: true } },
} satisfies Prisma.OutreachBatchInclude

type Batch = Omit<Prisma.OutreachBatchGetPayload<{ include: typeof batchInclude }>, 'renderings'> & {
  renderings: OutreachRenderingEntry[]
}

const readBatch = async (prisma: PrismaClient, id: string): Promise<Batch | null> => {
  const row = await prisma.outreachBatch.findUnique({ where: { id }, include: batchInclude })
  if (!row) return null
  return { ...row, renderings: parseOutreachRenderings(row.renderings) }
}

/** A pause, and for one the worker ends itself, the job that ends it, in one transaction. */
const pauseBatch = async (
  prisma: PrismaClient, batch: Pick<Batch, 'id'>, epochId: string, reason: OutreachPauseReason,
  waitMs: number | null,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const until = waitMs === null ? null : new Date(Date.now() + waitMs)
    if (!await pauseOutreachBatch(tx, { authorityEpochId: epochId, batchId: batch.id, reason, until })) return
    if (waitMs !== null) await enqueueOutreachSend(tx, { authorityEpochId: epochId, batchId: batch.id,
      delayMs: waitMs + 1_000 })
  })
}

/** A provider that keeps saying no waits twice as long as it has been since it last took a message. */
const providerWaitMs = async (prisma: PrismaClient, batch: Pick<Batch, 'id' | 'sentAt'>): Promise<number> => {
  const [row] = await prisma.$queryRaw<Array<{ last: Date | null }>>(Prisma.sql`
    SELECT max(sent_at) AS last FROM outreach_recipients WHERE batch_id = ${batch.id}::uuid AND state = 'sent'
  `)
  const last = row?.last ?? batch.sentAt ?? new Date()
  return newsletterPauseMs(Math.max(0, Date.now() - last.getTime()))
}

const keyMessage = (prisma: PrismaClient, sendKey: string): Promise<OutreachKeyMessage | null> =>
  prisma.commsMessage.findUnique({ where: { clientRequestId: sendKey },
    select: { conversationId: true, deliveryErrorCode: true, deliveryState: true, id: true } })

type Slice = { authority: PreparedSavedActorAuthority; batch: Batch; claims: OutreachClaim[]; epoch: OutreachEpoch }

/** Sends the claimed rows in order and settles each; untouched rows go back as they came. */
const deliverSlice = async (deps: OutreachSendDeps, slice: Slice, signal: AbortSignal): Promise<void> => {
  const { prisma } = deps
  const { authority, batch, epoch } = slice
  const renderings = new Map(batch.renderings.filter((row) => row.translatedFromRevision === batch.revision)
    .map((row) => [row.language, row]))
  const waiting = [...slice.claims]
  const startedAt = Math.min(Date.now(), Date.parse(waiting[0]!.claimedAt))
  let refusedInARow = 0
  try {
    // A drain or a lost lock stops the slice between two messages: the one in flight settles, the rest go back.
    while (waiting.length > 0 && !signal.aborted && Date.now() - startedAt < OUTREACH_SEND_WINDOW_MS) {
      const claim = waiting[0]!
      const rendering = renderings.get(claim.language)
      const merged = rendering ? outreachMessageFor(rendering, outreachRecipientValues(claim.fields)) : null
      if (!merged?.ok) {
        waiting.shift()
        await settleOutreachRecipient(prisma, claim, { reason: merged ? 'missing_field' : 'no_approved_template',
          to: 'skipped' })
        continue
      }
      // From the next line on the row may reach a provider, so it carries its key first — and a claim that is no
      // longer this worker's, or a presser who may no longer send, sends nothing.
      const stamp = await prisma.$transaction(async (tx) =>
        await presserMaySend(tx, authority, epoch) ? stampOutreachSendKey(tx, claim, epoch.id) : 'denied' as const)
      if (stamp === 'denied') { await pauseBatch(prisma, batch, epoch.id, 'authorization', null); break }
      if (!stamp) break
      waiting.shift()
      const answer = await deps.send({ actorContext: authority.actorContext,
        authorize: () => presserMaySend(prisma, authority, epoch), batch, body: merged.body, epoch,
        recipient: { id: claim.id, language: claim.language }, sendKey: stamp, subject: merged.subject,
        to: claim.address })
      const message = await keyMessage(prisma, stamp)
      const settlement = outreachSettlementForAnswer(answer, message)
      await settleOutreachRecipient(prisma, claim, settlement, settlement.to === 'pending' || !message ? undefined
        : { conversationId: message.conversationId, messageId: message.id })
      if (settlement.to === 'pending' && settlement.pause) {
        await pauseBatch(prisma, batch, epoch.id, settlement.pause.reason, settlement.pause.retryMs)
        break
      }
      refusedInARow = settlement.to === 'sent' ? 0 : refusedInARow + Number(isProviderRefusal(message, settlement))
      if (refusedInARow >= OUTREACH_REFUSALS_IN_A_ROW) {
        await pauseBatch(prisma, batch, epoch.id, 'providerLimit', await providerWaitMs(prisma, batch))
        break
      }
    }
  } finally {
    const claimedAt = waiting[0]?.claimedAt
    const ids = waiting.map((row) => row.id)
    if (claimedAt) await releaseOutreachClaims(prisma, { batchId: batch.id, claimedAt, ids })
  }
}

/**
 * The epoch's authority and the channel, looked at afresh by every job: a
 * channel switched off waits and is looked at again; a sign-in that no longer
 * stands, or a channel whose configuration changed, waits for a person.
 */
const prepareSlice = async (deps: OutreachSendDeps, batch: Batch, epochId: string): Promise<Slice | null> => {
  const { prisma } = deps
  if (batch.endpoint.status !== 'active') {
    await pauseBatch(prisma, batch, epochId, 'senderUnavailable', OUTREACH_LIMITS.senderRetryMs)
    return null
  }
  if (!await outreachWhatsAppRenderingsCurrent(prisma, batch)) {
    await pauseBatch(prisma, batch, epochId, 'senderUnavailable', OUTREACH_LIMITS.senderRetryMs)
    return null
  }
  const epoch = await currentOutreachSendAuthority(prisma, batch.id, epochId)
  if (!epoch) { await pauseBatch(prisma, batch, epochId, 'authorization', null); return null }
  const authority = await (deps.prepareAuthority ?? prepareOutreachAuthority)(prisma, epoch,
    deps.humanAuthorityAdmission)
  const standing = outreachStanding(authority)
  if (standing !== 'allowed') {
    await pauseBatch(prisma, batch, epochId, standing === 'unavailable' ? 'senderUnavailable' : 'authorization',
      standing === 'unavailable' ? OUTREACH_LIMITS.senderRetryMs : null)
    return null
  }
  const claimed = await claimOutreachRecipients(prisma, { authorityEpochId: epochId, batchId: batch.id,
    limit: OUTREACH_PACING[batch.channel as OutreachChannel] })
  if (claimed.length === 0) return null
  let consent: Awaited<ReturnType<OutreachConsentReader>> = new Map()
  try {
    if (batch.purpose === 'marketing') consent = await deps.readConsent({ authority, claims: claimed, epoch })
  } catch (error) {
    await releaseOutreachClaims(prisma, { batchId: batch.id, claimedAt: claimed[0]!.claimedAt,
      ids: claimed.map((claim) => claim.id) })
    if (!(error instanceof CustomerProviderError)) throw error
    const denied = error.code === 'UNAUTHORIZED'
    await pauseBatch(prisma, batch, epoch.id, denied ? 'authorization' : 'senderUnavailable',
      denied ? null : OUTREACH_LIMITS.senderRetryMs)
    return null
  }
  // STOP, unsubscribe, another batch's message, and CRM consent changed since review.
  const skips = await outreachSecondLook(prisma, batch, claimed, new Date(), consent)
  for (const claim of claimed) {
    const reason = skips.get(claim.id)
    if (reason) await settleOutreachRecipient(prisma, claim, { reason, to: 'skipped' })
  }
  const claims = claimed.filter((claim) => !skips.has(claim.id))
  return claims.length > 0 ? { authority, batch, claims, epoch } : null
}

export const sendOutreachBatch = async (
  deps: OutreachSendDeps, job: OutreachSendJob, context: { signal: AbortSignal },
): Promise<void> => {
  const { prisma } = deps
  let batch = await readBatch(prisma, job.batchId)
  if (!batch || batch.currentAuthorityId !== job.authorityEpochId) return
  await settleStaleOutreachClaims(prisma, batch.id)
  if (batch.status === 'paused') {
    // The job a pause queued for its own end revives it; one that comes early leaves it for that job or the sweep.
    if (await reviveOutreachBatch(prisma, batch.id) !== job.authorityEpochId) {
      await finishOutreachBatchIfSettled(prisma, batch.id)
      return
    }
    batch = await readBatch(prisma, job.batchId)
  }
  if (!batch || batch.status !== 'sending' || batch.currentAuthorityId !== job.authorityEpochId) return
  if (!batch.cancelRequestedAt) {
    const slice = await prepareSlice(deps, batch, job.authorityEpochId)
    if (slice) await deliverSlice(deps, slice, context.signal)
  }
  if (await finishOutreachBatchIfSettled(prisma, batch.id)) return
  const after = await readBatch(prisma, batch.id)
  // A pause queued the job that ends it in the transaction that set it.
  if (!after || after.status !== 'sending' || after.currentAuthorityId !== job.authorityEpochId) return
  // Rows are waiting, or another worker still holds some: the next minute's job.
  await enqueueOutreachSend(prisma, { ...job, delayMs: OUTREACH_SEND_INTERVAL_MS })
}
