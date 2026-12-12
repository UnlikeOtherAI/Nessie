import type { PrismaClient } from '@prisma/client'
import { sendMicrosoftDraft } from '@nessie/comms-microsoft'

import { STALE_CLAIM_WINDOW_MS } from './gmail-draft-dispatch.js'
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
  const release = () => prisma.microsoftDraftAction.updateMany({
    where: { id: row.id, state: 'dispatching' },
    data: { state: 'draft', claimedAt: null, sendAfter: null, heldHumanSendFingerprint: null },
  })
  const unknown = () => prisma.microsoftDraftAction.updateMany({
    where: { id: row.id, state: 'dispatching' },
    data: { state: 'delivery_unknown', claimedAt: null, sendAfter: null },
  })
  if (!validationClaimedAt && row.heldHumanSendFingerprint !== row.contentFingerprint) {
    await release()
    throw new MicrosoftDraftError('DRAFT_NOT_SENDABLE', 'human Send approval is required')
  }
  const providerDraftId = row.providerDraftId
  if (!providerDraftId) {
    await unknown()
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
    if (!isLiveDraftUnchanged(row.contentFingerprint, live)) throw new MicrosoftDraftError('DRAFT_CHANGED')
  } catch (error) {
    // Nothing was sent: back to an editable draft that must be validated again.
    await release()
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
      await release()
      throw error
    }
    await unknown()
    throw new MicrosoftDraftError('DELIVERY_UNKNOWN', (error as Error).message)
  }
  const settled = await prisma.microsoftDraftAction.updateMany({
    where: { id: row.id, state: 'dispatching', claimedAt: now },
    data: { state: 'sent', sentAt: now, sentMessageId: providerDraftId, sendAfter: null, claimedAt: null },
  })
  if (settled.count !== 1) throw new MicrosoftDraftError('DELIVERY_UNKNOWN')
  const updated = await prisma.microsoftDraftAction.findUniqueOrThrow({ where: { id: row.id } })
  return { status: 'sent' as const, sentMessageId: providerDraftId, action: toMicrosoftRecord(updated) }
}

/** An abandoned create or send is ambiguous and is never tried again. */
export const resolveStaleMicrosoftDispatches = async (
  prisma: PrismaClient,
  deps: Pick<MicrosoftDraftDeps, 'now'> = {},
): Promise<Array<{ id: string; organizationId: string }>> => {
  const staleAt = new Date((deps.now?.() ?? new Date()).getTime() - STALE_CLAIM_WINDOW_MS)
  const where = { state: { in: ['creating' as const, 'dispatching' as const] }, claimedAt: { lt: staleAt } }
  const candidates = await prisma.microsoftDraftAction.findMany({
    where, orderBy: { claimedAt: 'asc' }, select: { id: true, organizationId: true }, take: 50,
  })
  const resolved: Array<{ id: string; organizationId: string }> = []
  for (const candidate of candidates) {
    const result = await prisma.microsoftDraftAction.updateMany({
      where: { id: candidate.id, ...where },
      data: { state: 'delivery_unknown', claimedAt: null, sendAfter: null },
    })
    if (result.count === 1) resolved.push(candidate)
  }
  return resolved
}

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
