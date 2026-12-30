import type { PrismaClient } from '@prisma/client'
import { getGmailDraft, sendGmailMessage } from '@nessie/comms-google'

import {
  NEW_DRAFT_SEND, resolveStaleDraftSends, settleUnknownDraft, settleUnsentDraft, type DraftSendClaim,
} from './draft-send-settlement.js'
import {
  GmailDraftError,
  type GmailDraftDeps,
  type SendDraftResult,
  gmailFetch,
  loadCredential,
} from './gmail-drafts.js'
import { toRecord } from './gmail-draft-record.js'
import { onlyRecipientOf } from './mail-delivery-alerts.js'
import { bindAutomaticReplyHtml, fingerprintOf, isSendableDraft } from './gmail-draft-fingerprint.js'

/** A stalled provider request is ambiguous, never eligible for another send. */
export const STALE_CLAIM_WINDOW_MS = 2 * 60 * 1000

/** See `resolveStaleDraftSends`. */
export const resolveStaleGmailDispatches = (
  prisma: PrismaClient,
  deps: Pick<GmailDraftDeps, 'now'> = {},
): Promise<Array<{ id: string; organizationId: string }>> => resolveStaleDraftSends(prisma, 'gmail',
  new Date((deps.now?.() ?? new Date()).getTime() - STALE_CLAIM_WINDOW_MS))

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
  const claim: DraftSendClaim = { source: 'gmail', row, claimedAt: now, senderWaits: validationClaimedAt !== undefined }
  let recipient: string | null = null
  const approvalMissing = new GmailDraftError('DRAFT_NOT_SENDABLE', 'human Send approval is required')
  if ((!validationClaimedAt && row.heldHumanSendFingerprint !== row.contentFingerprint)
    || (authorizeAgentSend && !await authorizeAgentSend())) {
    await settleUnsentDraft(prisma, claim, approvalMissing)
    throw approvalMissing
  }
  if (!row.providerDraftId) {
    await settleUnknownDraft(prisma, claim)
    throw new GmailDraftError('DELIVERY_UNKNOWN')
  }
  const fetchImpl = gmailFetch(deps)
  let credential
  let captured: Awaited<ReturnType<typeof getGmailDraft>>
  try {
    credential = await loadCredential(prisma, {
      organizationId: row.organizationId,
      userId: row.ownerUserId,
      connectionId: row.connectionId,
      capabilityId: 'gmail.compose',
    }, deps)
    try {
      captured = await getGmailDraft(fetchImpl, credential.credential.accessToken, row.providerDraftId)
    } catch (error) {
      throw new GmailDraftError('PROVIDER_FAILED', (error as Error).message, { cause: error })
    }
    recipient = onlyRecipientOf(captured)
    // An automatic reply binds its HTML beside a plain draft; every other HTML draft proves itself.
    if (!captured.editable && (deps.automaticReplyHtml || !isSendableDraft(captured, row.contentFingerprint))) {
      throw new GmailDraftError('DRAFT_NOT_SENDABLE', 'edit this unsupported draft in Gmail')
    }
    if (bindAutomaticReplyHtml(fingerprintOf(captured), deps.automaticReplyHtml) !== row.contentFingerprint) {
      throw new GmailDraftError('DRAFT_CHANGED')
    }
  } catch (error) {
    // No send has started, so going back cannot duplicate one, and the next
    // attempt validates the provider's version again.
    await settleUnsentDraft(prisma, claim, error, recipient)
    throw error
  }
  if (authorizeAgentSend && !await authorizeAgentSend()) {
    await settleUnsentDraft(prisma, claim, approvalMissing, recipient)
    throw approvalMissing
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
      await settleUnsentDraft(prisma, claim, new GmailDraftError('CAPABILITY_BLOCKED'), recipient)
      throw error
    }
    await settleUnknownDraft(prisma, claim, recipient)
    throw new GmailDraftError('DELIVERY_UNKNOWN', (error as Error).message, { cause: error })
  }
  if (!sent) throw new GmailDraftError('DELIVERY_UNKNOWN')
  const settled = await prisma.gmailDraftAction.updateMany({
    where: { id: row.id, state: 'dispatching', claimedAt: now },
    data: {
      state: 'sent', sentAt: now, sentMessageId: sent.messageId,
      sendAfter: null, claimedAt: null, ...NEW_DRAFT_SEND,
    },
  })
  if (settled.count !== 1) throw new GmailDraftError('DELIVERY_UNKNOWN')
  const updated = await prisma.gmailDraftAction.findUniqueOrThrow({ where: { id: row.id } })
  // Gmail has no conditional draft DELETE. Keeping this provider draft is the
  // only safe choice: an owner can edit it between any read and DELETE, and a
  // best-effort cleanup must not erase their newer words after older bytes sent.
  return { status: 'sent', sentMessageId: sent.messageId, action: toRecord(updated) }
}
