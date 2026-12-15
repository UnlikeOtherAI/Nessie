import { captureWorkerFault, captureWorkerRemoteFault } from '../instrument.js'
import type { PrismaClient } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import {
  dispatchClaimedDraft,
  dispatchClaimedMicrosoftDraft,
  resolveStaleMicrosoftDispatches,
  resolveStaleMicrosoftDraftClaims,
  resolveStaleGmailDraftValidations,
  resolveStaleGmailDraftUpdates,
  resolveStaleGmailDispatches,
} from '@nessie/team-admin'

import { sweepHeldMailboxSends, sweepStaleMailboxSendActions, writeMailSendAudit } from './mailbox-send-sweep.js'

/**
 * Dispatch email whose undo window has elapsed.
 *
 * The undo affordance only exists because the send is *held*, so this sweep is
 * what makes a held send eventually real. Without it a human-confirmed send would sit
 * in `sending` forever, which is worse than not offering undo at all.
 *
 * The claim lives inside `dispatchClaimedDraft`: it flips `sending` to
 * `dispatching` atomically BEFORE any Gmail call, so two worker replicas
 * ticking the same interval can never both send one email. A worker that dies
 * after starting Gmail's request is marked `delivery_unknown`, not reclaimed:
 * a lost response is not evidence that Gmail did not accept the message.
 *
 * Each row is dispatched independently and a failure never stops the batch:
 * one provider error must not strand every other person's mail behind it. A
 * provider outcome we cannot prove is audited as unknown, never asserted as a
 * failed delivery.
 */
export const writeGmailDraftDispatchAudit = async (
  prisma: PrismaClient,
  input: { action: 'gmail.draft.sent' | 'gmail.draft.delivery_unknown' | 'gmail.draft.review_required'
    id: string; organizationId: string },
  writer: typeof writeAuditEntry = writeAuditEntry,
): Promise<void> => {
  try {
    await writer(prisma, {
      action: input.action,
      actorId: 'gmail-draft-dispatch',
      actorType: 'system',
      metadata: { status: input.action === 'gmail.draft.sent' ? 'sent'
        : input.action === 'gmail.draft.review_required' ? 'draft' : 'delivery_unknown' },
      organizationId: input.organizationId,
      outcome: input.action === 'gmail.draft.sent' ? 'success' : 'error',
      requestId: `gmail-draft-dispatch:${input.id}`,
      resourceId: input.id,
      resourceType: 'gmail_draft_action',
    })
  } catch (error) {
    captureWorkerFault(error, 'gmail_send', 'dispatch_audit_failed')
    // The provider state is already durable. An audit outage cannot retry or
    // roll back a send, and must not prevent later rows from dispatching.
    console.error('[worker.gmail-send-sweep] failed to write audit transition')
  }
}

const microsoftAudit = (
  prisma: PrismaClient,
  row: { id: string; organizationId: string },
  status: 'sent' | 'delivery_unknown' | 'not_sent',
) => writeMailSendAudit(prisma, {
  actorId: 'microsoft-draft-dispatch', id: row.id, organizationId: row.organizationId,
  resourceType: 'microsoft_draft_action', status,
})

/** Outlook's held sends, claimed and settled the same way as Gmail's. */
export const sweepDueMicrosoftSends = async (
  prisma: PrismaClient,
  deps: Parameters<typeof dispatchClaimedMicrosoftDraft>[2],
): Promise<{ dispatched: number; failed: number; deliveryUnknown: number }> => {
  const now = deps.now?.() ?? new Date()
  await resolveStaleMicrosoftDraftClaims(prisma, { now: () => now })
  const stale = await resolveStaleMicrosoftDispatches(prisma, { now: () => now })
  for (const row of stale) await microsoftAudit(prisma, row, 'delivery_unknown')
  const due = await prisma.microsoftDraftAction.findMany({
    where: { state: 'sending', sendAfter: { lte: now } },
    select: { id: true, organizationId: true },
    take: 50,
    orderBy: { sendAfter: 'asc' },
  })
  let dispatched = 0
  let failed = 0
  for (const row of due) {
    try {
      await dispatchClaimedMicrosoftDraft(prisma, row.id, deps)
      await microsoftAudit(prisma, row, 'sent')
      dispatched += 1
    } catch {
      const action = await prisma.microsoftDraftAction.findUnique({ where: { id: row.id }, select: { state: true } })
      if (action?.state === 'delivery_unknown') await microsoftAudit(prisma, row, 'delivery_unknown')
      if (action?.state === 'draft') await microsoftAudit(prisma, row, 'not_sent')
      failed += 1
    }
  }
  return { dispatched, failed, deliveryUnknown: stale.length }
}

export const sweepDueGmailSends = async (
  prisma: PrismaClient,
  deps: { encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput; now?: () => Date },
): Promise<{ dispatched: number; failed: number; deliveryUnknown: number }> => {
  const now = deps.now?.() ?? new Date()
  await resolveStaleGmailDraftUpdates(prisma, { now: () => now })
  await resolveStaleGmailDraftValidations(prisma, { now: () => now })
  const staleDeliveryUnknown = await resolveStaleGmailDispatches(prisma, { now: () => now })
  for (const row of staleDeliveryUnknown) {
    await writeGmailDraftDispatchAudit(prisma, {
      action: 'gmail.draft.delivery_unknown', id: row.id, organizationId: row.organizationId,
    })
  }
  // Abandoned SMTP claims use this same periodic mail-send seam to settle
  // safely and surface once.
  await sweepStaleMailboxSendActions(prisma, { now: () => now })
  const due = await prisma.gmailDraftAction.findMany({
    where: { state: 'sending', sendAfter: { lte: now } },
    select: { id: true, organizationId: true },
    // Bounded so one very large backlog cannot monopolise a sweep tick.
    take: 50,
    orderBy: { sendAfter: 'asc' },
  })

  let dispatched = 0
  let failed = 0
  for (const row of due) {
    try {
      await dispatchClaimedDraft(prisma, row.id, deps)
      await writeGmailDraftDispatchAudit(prisma, {
        action: 'gmail.draft.sent', id: row.id, organizationId: row.organizationId,
      })
      dispatched += 1
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      if (code !== 'DRAFT_NOT_SENDABLE' && code !== 'DRAFT_CHANGED') {
        captureWorkerRemoteFault(error, 'gmail_send', 'draft_dispatch_failed')
      }
      const action = await prisma.gmailDraftAction.findUnique({
        where: { id: row.id }, select: { state: true },
      })
      if (action?.state === 'delivery_unknown') {
        await writeGmailDraftDispatchAudit(prisma, {
          action: 'gmail.draft.delivery_unknown', id: row.id, organizationId: row.organizationId,
        })
      }
      if (action?.state === 'draft') {
        await writeGmailDraftDispatchAudit(prisma, {
          action: 'gmail.draft.review_required', id: row.id, organizationId: row.organizationId,
        })
      }
      // The dispatcher either returned this row to draft before any provider
      // request, or made an explicitly unknown terminal outcome. Count and continue.
      failed += 1
    }
  }
  // One provider's trouble never holds another's mail.
  for (const sweep of [sweepHeldMailboxSends, sweepDueMicrosoftSends]) {
    try {
      await sweep(prisma, deps)
    } catch {
      console.error('[worker.mail-send-sweep] failed to sweep held sends')
    }
  }
  return { dispatched, failed, deliveryUnknown: staleDeliveryUnknown.length }
}
