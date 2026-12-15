import type { PrismaClient } from '@prisma/client'
import { getGmailDraft, sendGmailMessage } from '@nessie/comms-google'

import {
  GmailDraftError,
  type GmailDraftDeps,
  type SendDraftResult,
  gmailFetch,
  loadCredential,
} from './gmail-drafts.js'
import { toRecord } from './gmail-draft-record.js'
import { bindAutomaticReplyHtml, fingerprintOf, isSendableDraft } from './gmail-draft-fingerprint.js'

/** A stalled provider request is ambiguous, never eligible for another send. */
export const STALE_CLAIM_WINDOW_MS = 2 * 60 * 1000

/**
 * Make abandoned create/send attempts visible without guessing whether Gmail
 * accepted them. This is deliberately a terminal state, not a reclaim.
 */
export const resolveStaleGmailDispatches = async (
  prisma: PrismaClient,
  deps: Pick<GmailDraftDeps, 'now'> = {},
): Promise<Array<{ id: string; organizationId: string }>> => {
  const now = deps.now?.() ?? new Date()
  const staleAt = new Date(now.getTime() - STALE_CLAIM_WINDOW_MS)
  const candidates = await prisma.gmailDraftAction.findMany({
    where: {
      state: { in: ['creating', 'dispatching'] },
      claimedAt: { lt: staleAt },
    },
    orderBy: { claimedAt: 'asc' },
    select: { id: true, organizationId: true },
    take: 50,
  })
  const resolved: Array<{ id: string; organizationId: string }> = []
  for (const candidate of candidates) {
    const result = await prisma.gmailDraftAction.updateMany({
      where: {
        id: candidate.id,
        state: { in: ['creating', 'dispatching'] },
        claimedAt: { lt: staleAt },
      },
      data: { state: 'delivery_unknown', claimedAt: null, sendAfter: null },
    })
    if (result.count === 1) resolved.push(candidate)
  }
  return resolved
}

/**
 * Only an edit still before Gmail's PUT boundary is recoverable. Once an edit
 * enters `update_unknown`, Gmail may have accepted the replacement and the
 * draft stays locked until a person resolves it in Gmail.
 */
export const resolveStaleGmailDraftUpdates = async (
  prisma: PrismaClient,
  deps: Pick<GmailDraftDeps, 'now'> = {},
): Promise<number> => {
  const now = deps.now?.() ?? new Date()
  const staleAt = new Date(now.getTime() - STALE_CLAIM_WINDOW_MS)
  const recovered = await prisma.gmailDraftAction.updateMany({
    where: { state: 'updating', claimedAt: { lt: staleAt } },
    data: { state: 'draft', claimedAt: null },
  })
  return recovered.count
}

/** A stalled validation has not started Gmail send, so release it safely. */
export const resolveStaleGmailDraftValidations = async (
  prisma: PrismaClient,
  deps: Pick<GmailDraftDeps, 'now'> = {},
): Promise<number> => {
  const now = deps.now?.() ?? new Date()
  const staleAt = new Date(now.getTime() - STALE_CLAIM_WINDOW_MS)
  const recovered = await prisma.gmailDraftAction.updateMany({
    where: { state: 'sending', sendAfter: null, claimedAt: { lt: staleAt } },
    data: { state: 'draft', claimedAt: null },
  })
  return recovered.count
}

/**
 * Claim then send exactly once. Once a Gmail send request starts, any failure
 * is externally ambiguous: retaining a retryable draft could duplicate mail.
 */
export const dispatchClaimedDraft = async (
  prisma: PrismaClient,
  draftActionId: string,
  deps: GmailDraftDeps,
  validationClaimedAt?: Date,
  authorizeAgentSend?: () => Promise<boolean>,
): Promise<SendDraftResult> => {
  const now = deps.now?.() ?? new Date()
  const claimed = await prisma.gmailDraftAction.updateMany({
    where: {
      id: draftActionId,
      state: 'sending',
      // A validating owner send claims its own `sendAfter: null` row. The sweep
      // (no `validationClaimedAt`) must claim only a hold whose window has
      // actually elapsed: without this, an undo followed by a fresh send lets
      // the sweep seize the re-armed validating row and dispatch with no hold.
      ...(validationClaimedAt
        ? { claimedAt: validationClaimedAt, sendAfter: null }
        : { sendAfter: { lte: now, not: null } }),
    },
    data: { state: 'dispatching', claimedAt: now },
  })
  if (claimed.count !== 1) throw new GmailDraftError('DRAFT_NOT_SENDABLE')
  const row = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: draftActionId } })
  if ((!validationClaimedAt && row.heldHumanSendFingerprint !== row.contentFingerprint)
    || (authorizeAgentSend && !await authorizeAgentSend())) {
    await prisma.gmailDraftAction.updateMany({ where: { id: row.id, state: 'dispatching', claimedAt: now },
      data: { state: 'draft', claimedAt: null, sendAfter: null, heldHumanSendFingerprint: null } })
    throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'human Send approval is required')
  }
  if (!row.providerDraftId) {
    await prisma.gmailDraftAction.updateMany({
      where: { id: row.id, state: 'dispatching' },
      data: { state: 'delivery_unknown', claimedAt: null, sendAfter: null },
    })
    throw new GmailDraftError('DELIVERY_UNKNOWN')
  }
  let credential
  try {
    credential = await loadCredential(prisma, {
      organizationId: row.organizationId,
      userId: row.ownerUserId,
      connectionId: row.connectionId,
      capabilityId: 'gmail.compose',
    }, deps)
  } catch (error) {
    // No provider request has started, so returning to draft cannot duplicate.
    // Clear the hold too: a `draft` row carrying a stale `sendAfter` misreports
    // its own status read.
    await prisma.gmailDraftAction.updateMany({
      where: { id: row.id, state: 'dispatching' },
      data: { state: 'draft', claimedAt: null, sendAfter: null, heldHumanSendFingerprint: null },
    })
    throw error
  }
  const fetchImpl = gmailFetch(deps)
  let captured: Awaited<ReturnType<typeof getGmailDraft>>
  try {
    captured = await getGmailDraft(fetchImpl, credential.credential.accessToken, row.providerDraftId)
    // An automatic reply binds its HTML beside a plain draft; every other HTML draft proves itself.
    if (!captured.editable && (deps.automaticReplyHtml || !isSendableDraft(captured, row.contentFingerprint))) {
      throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'edit this unsupported draft in Gmail')
    }
    if (bindAutomaticReplyHtml(fingerprintOf(captured), deps.automaticReplyHtml) !== row.contentFingerprint) {
      throw new GmailDraftError('DRAFT_CHANGED')
    }
  } catch (error) {
    // A failed validation/read never started a send. Returning to draft is
    // safe, and forces the next attempt to validate the provider version.
    await prisma.gmailDraftAction.updateMany({
      where: { id: row.id, state: 'dispatching' },
      data: { state: 'draft', claimedAt: null, sendAfter: null, heldHumanSendFingerprint: null },
    })
    if (error instanceof GmailDraftError) throw error
    throw new GmailDraftError('PROVIDER_FAILED', (error as Error).message, { cause: error })
  }
  if (authorizeAgentSend && !await authorizeAgentSend()) {
    await prisma.gmailDraftAction.updateMany({ where: { id: row.id, state: 'dispatching', claimedAt: now },
      data: { state: 'draft', claimedAt: null, sendAfter: null, heldHumanSendFingerprint: null } })
    throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'human Send approval is required')
  }
  let sent
  let providerStarted = false
  try {
    // Send the bytes we just verified, rather than asking Gmail to send its
    // mutable draft id. A later Gmail edit therefore cannot alter this send.
    const send = async () => {
      providerStarted = true
      return sendGmailMessage(fetchImpl, credential.credential.accessToken, {
      to: captured.to,
      cc: captured.cc,
      bcc: captured.bcc,
      subject: captured.subject,
      body: captured.body,
      ...(deps.automaticReplyHtml ? { bodyHtml: deps.automaticReplyHtml }
        : captured.html !== undefined ? { bodyHtml: captured.html } : {}),
      ...(!deps.automaticReplyHtml && captured.inlineImages ? { inlineImages: captured.inlineImages } : {}),
      attachments: captured.attachmentContents,
      ...(deps.automaticReply ? { autoSubmitted: 'auto-replied' as const } : {}),
      ...(captured.inReplyTo ? { inReplyTo: captured.inReplyTo } : {}),
      ...(captured.references.length > 0 ? { references: captured.references } : {}),
      }, captured.threadId ?? row.providerThreadId ?? undefined)
    }
    sent = deps.authorizeDispatch ? await deps.authorizeDispatch(send) : await send()
  } catch (error) {
    if (!providerStarted) {
      await prisma.gmailDraftAction.updateMany({ where: { id: row.id, state: 'dispatching' },
        data: { state: 'draft', sendAfter: null, claimedAt: null } })
      throw error
    }
    await prisma.gmailDraftAction.updateMany({
      where: { id: row.id, state: 'dispatching' },
      data: { state: 'delivery_unknown', sendAfter: null, claimedAt: null },
    })
    throw new GmailDraftError('DELIVERY_UNKNOWN', (error as Error).message, { cause: error })
  }
  if (!sent) throw new GmailDraftError('DELIVERY_UNKNOWN')
  const settled = await prisma.gmailDraftAction.updateMany({
    where: { id: row.id, state: 'dispatching', claimedAt: now },
    data: {
      state: 'sent', sentAt: now, sentMessageId: sent.messageId,
      sendAfter: null, claimedAt: null,
    },
  })
  if (settled.count !== 1) throw new GmailDraftError('DELIVERY_UNKNOWN')
  const updated = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: row.id } })
  // Gmail has no conditional draft DELETE. Keeping this provider draft is the
  // only safe choice: an owner can edit it between any read and DELETE, and a
  // best-effort cleanup must not erase their newer words after older bytes sent.
  return { status: 'sent', sentMessageId: sent.messageId, action: toRecord(updated) }
}
