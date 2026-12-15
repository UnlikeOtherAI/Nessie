import { Prisma, type PrismaClient } from '@prisma/client'
import type { OutreachApprovalState } from '@nessie/schemas'

import type { WhatsAppTemplateClient } from './client.js'
import {
  approvalStateForProvider,
  DECIDED_APPROVAL_STATES,
  nextApprovalState,
  parseProviderTemplateRef,
  type WhatsAppTemplateEvent,
} from './status.js'

/**
 * The provider's word on a submitted variant, from the webhook or the poll
 * (docs/standards/outreach.md → "WhatsApp approval"). Every write names the
 * state it moves the variant from, so a webhook and a poll answering at once,
 * or a replayed delivery, move it at most once.
 */

/** Moves one variant if the state machine allows it from where it stands now. True when it moved. */
export const moveVariantStanding = async (
  prisma: PrismaClient,
  variant: { id: string; approvalState: string },
  incoming: OutreachApprovalState,
  reason: string | null,
  now: Date,
): Promise<boolean> => {
  const next = nextApprovalState(variant.approvalState as OutreachApprovalState, incoming)
  if (!next) return false
  const moved = await prisma.messageTemplateVariant.updateMany({
    where: { approvalState: variant.approvalState, channel: 'whatsapp', id: variant.id },
    data: { approvalState: next, decidedAt: DECIDED_APPROVAL_STATES.includes(next) ? now : null,
      rejectionReason: next === 'rejected' ? reason : null },
  })
  return moved.count > 0
}

/**
 * One webhook event. The provider's template id is unique to it, and the
 * envelope was verified as our topic's before this is called; a template the
 * deployment does not know is not an error.
 */
export const applyWhatsAppTemplateEvent = async (
  prisma: PrismaClient, event: WhatsAppTemplateEvent, now: Date = new Date(),
): Promise<number> => {
  const variants = await prisma.messageTemplateVariant.findMany({
    where: { channel: 'whatsapp', providerTemplateId: { endsWith: `/${event.templateId}` } },
    select: { approvalState: true, id: true, providerTemplateId: true },
  })
  let moved = 0
  for (const variant of variants) {
    if (parseProviderTemplateRef(variant.providerTemplateId ?? '')?.templateId !== event.templateId) continue
    if (await moveVariantStanding(prisma, variant, event.state, event.reason, now)) moved += 1
  }
  return moved
}

/** How often each waiting variant is asked about; the timer itself runs every minute. */
export const WHATSAPP_POLL_INTERVAL_MS = 10 * 60_000
const POLL_BATCH = 25

/**
 * The poll: variants still waiting on the provider — submitted, or paused
 * and possibly reinstated — that nobody asked about for ten minutes. The
 * claim stamps `updated_at` under `SKIP LOCKED`, so every API replica may run
 * it and no two ask about the same variant; the asking happens outside the
 * claim's transaction.
 */
export const pollWhatsAppTemplates = async (
  prisma: PrismaClient,
  client: WhatsAppTemplateClient,
  now: Date = new Date(),
): Promise<{ asked: number; moved: number; failed: number }> => {
  const due = new Date(now.getTime() - WHATSAPP_POLL_INTERVAL_MS)
  const claimed = await prisma.$queryRaw<Array<{ id: string; approval_state: string; provider_template_id: string }>>(
    Prisma.sql`
      WITH due AS (
        SELECT id FROM message_template_variants
        WHERE channel = 'whatsapp' AND approval_state IN ('submitted', 'paused')
          AND provider_template_id IS NOT NULL AND updated_at <= ${due}
        ORDER BY updated_at, id
        LIMIT ${POLL_BATCH}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE message_template_variants v SET updated_at = ${now}
      FROM due WHERE v.id = due.id
      RETURNING v.id, v.approval_state, v.provider_template_id`)
  let moved = 0
  let failed = 0
  for (const row of claimed) {
    const ref = parseProviderTemplateRef(row.provider_template_id)
    try {
      if (!ref) throw new Error('Unreadable provider reference')
      const standing = await client.read(ref)
      const state = approvalStateForProvider(standing.status)
      if (state && await moveVariantStanding(prisma, { approvalState: row.approval_state, id: row.id }, state,
        standing.reason, now)) moved += 1
    } catch { failed += 1 }
  }
  return { asked: claimed.length, failed, moved }
}
