import type { PrismaClient } from '@prisma/client'
import { sendMicrosoftDraft } from '@nessie/comms-microsoft'

import {
  NEW_DRAFT_SEND, resolveStaleDraftSends, settleUnknownDraft, settleUnsentDraft, type DraftSendClaim,
} from './draft-send-settlement.js'
import { STALE_CLAIM_WINDOW_MS } from './gmail-draft-dispatch.js'
import { onlyRecipientOf } from './mail-delivery-alerts.js'
import {
  draftClient,
  isLiveDraftUnchanged,
  loadMicrosoftDraftCredential,
  MicrosoftDraftError,
  readLiveMicrosoftDraft,
  toMicrosoftRecord,
  type MicrosoftDraftDeps,
} from './microsoft-draft-record.js'

/**
 * Claim then send exactly once. Graph sends the draft by id and has no
 * conditional send, so the live draft is compared immediately before the call.
 */
export const dispatchClaimedMicrosoftDraft = async (
  prisma: PrismaClient,
  draftActionId: string,
  deps: MicrosoftDraftDeps,
  validationClaimedAt?: Date,
) => {
  const now = deps.now?.() ?? new Date()
  const claimed = await prisma.microsoftDraftAction.updateMany({
    where: {
      id: draftActionId,
      state: 'sending',
      // The sweep claims only a hold whose window has elapsed, never a send still validating.
      ...(validationClaimedAt
        ? { claimedAt: validationClaimedAt, sendAfter: null }
        : { sendAfter: { lte: now, not: null } }),
    },
    data: { state: 'dispatching', claimedAt: now },
  })
  if (claimed.count !== 1) throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE')
  const row = await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: draftActionId } })
  const claim: DraftSendClaim = { source: 'microsoft', row, claimedAt: now, senderWaits: validationClaimedAt !== undefined }
  let recipient: string | null = null
  if (!validationClaimedAt && row.heldHumanSendFingerprint !== row.contentFingerprint) {
    const approvalMissing = new MicrosoftDraftError('DRAFT_NOT_SENDABLE', 'human Send approval is required')
    await settleUnsentDraft(prisma, claim, approvalMissing)
    throw approvalMissing
  }
  const providerDraftId = row.providerDraftId
  if (!providerDraftId) {
    await settleUnknownDraft(prisma, claim)
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  }
  const client = draftClient(deps)
  let accessToken: string
  try {
    const credential = await loadMicrosoftDraftCredential(prisma, {
      organizationId: row.organizationId, userId: row.ownerUserId,
      connectionId: row.connectionId, capabilityId: 'mail.send',
    }, deps)
    accessToken = credential.credential.accessToken
    const live = await readLiveMicrosoftDraft(client, accessToken, providerDraftId)
    recipient = onlyRecipientOf(live)
    if (!isLiveDraftUnchanged(row.contentFingerprint, live)) throw new MicrosoftDraftError('DRAFT_CHANGED')
  } catch (error) {
    // Nothing was sent, and the next attempt validates the live draft again.
    await settleUnsentDraft(prisma, claim, error, recipient)
    if (error instanceof MicrosoftDraftError) throw error
    throw new MicrosoftDraftError('PROVIDER_FAILED', (error as Error).message)
  }
  let providerStarted = false
  try {
    const send = async () => {
      providerStarted = true
      await sendMicrosoftDraft(client, accessToken, providerDraftId)
    }
    if (deps.authorizeDispatch) await deps.authorizeDispatch(send)
    else await send()
  } catch (error) {
    if (!providerStarted) {
      await settleUnsentDraft(prisma, claim, new MicrosoftDraftError('CAPABILITY_BLOCKED'), recipient)
      throw error
    }
    await settleUnknownDraft(prisma, claim, recipient)
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN', (error as Error).message)
  }
  const settled = await prisma.microsoftDraftAction.updateMany({
    where: { id: row.id, state: 'dispatching', claimedAt: now },
    data: { state: 'sent', sentAt: now, sentMessageId: providerDraftId, sendAfter: null, claimedAt: null, ...NEW_DRAFT_SEND },
  })
  if (settled.count !== 1) throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  const updated = await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: row.id } })
  return { status: 'sent' as const, sentMessageId: providerDraftId, action: toMicrosoftRecord(updated) }
}

/** See `resolveStaleDraftSends`. */
export const resolveStaleMicrosoftDispatches = (
  prisma: PrismaClient,
  deps: Pick<MicrosoftDraftDeps, 'now'> = {},
): Promise<Array<{ id: string; organizationId: string }>> => resolveStaleDraftSends(prisma, 'microsoft',
  new Date((deps.now?.() ?? new Date()).getTime() - STALE_CLAIM_WINDOW_MS))

/** A validation that stalled never reached Outlook's send, so it is safe to release. */
export const resolveStaleMicrosoftDraftClaims = async (
  prisma: PrismaClient,
  deps: Pick<MicrosoftDraftDeps, 'now'> = {},
): Promise<number> => {
  const staleAt = new Date((deps.now?.() ?? new Date()).getTime() - STALE_CLAIM_WINDOW_MS)
  const recovered = await prisma.microsoftDraftAction.updateMany({
    where: { state: 'sending', sendAfter: null, claimedAt: { lt: staleAt } },
    data: { state: 'draft', claimedAt: null },
  })
  return recovered.count
}
