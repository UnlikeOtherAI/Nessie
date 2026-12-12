import { Prisma, type PrismaClient } from '@prisma/client'
import type { OutreachApprovalState } from '@nessie/schemas'
import { parseMessageTemplateVariants, serializeMessageTemplateVariants } from '@nessie/team-admin'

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
  variant: { id: string; approvalState: string; templateId?: string },
  incoming: OutreachApprovalState,
  reason: string | null,
  now: Date,
): Promise<boolean> => {
  const next = nextApprovalState(variant.approvalState as OutreachApprovalState, incoming)
  if (!next) return false
  return prisma.$transaction(async (tx) => {
    const templateIds = variant.templateId
      ? [{ id: variant.templateId }]
      : await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id::text AS id FROM message_templates
          WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(variants) AS v WHERE v->>'id' = ${variant.id})
          LIMIT 1`)
    const templateId = templateIds[0]?.id
    if (!templateId) return false
    await tx.$queryRaw(Prisma.sql`SELECT id FROM message_templates WHERE id = ${templateId}::uuid FOR UPDATE`)
    const tpl = await tx.messageTemplate.findUnique({ where: { id: templateId }, select: { variants: true } })
    if (!tpl) return false
    const variants = parseMessageTemplateVariants(tpl.variants, templateId)
    const idx = variants.findIndex((v) =>
      v.id === variant.id && v.channel === 'whatsapp' && v.approvalState === variant.approvalState)
    if (idx < 0) return false
    variants[idx] = {
      ...variants[idx]!,
      approvalState: next,
      decidedAt: DECIDED_APPROVAL_STATES.includes(next) ? now : null,
      rejectionReason: next === 'rejected' ? reason : null,
      updatedAt: now,
    }
    await tx.messageTemplate.update({
      where: { id: templateId },
      data: { variants: serializeMessageTemplateVariants(variants) },
    })
    return true
  })
}

/**
 * One webhook event. The provider's template id is unique to it, and the
 * envelope was verified as our topic's before this is called; a template the
 * deployment does not know is not an error.
 */
export const applyWhatsAppTemplateEvent = async (
  prisma: PrismaClient, event: WhatsAppTemplateEvent, now: Date = new Date(),
): Promise<number> => {
  const suffix = `%/${event.templateId}`
  const rows = await prisma.$queryRaw<Array<{ id: string; variants: unknown }>>(Prisma.sql`
    SELECT id::text AS id, variants FROM message_templates
    WHERE EXISTS (
      SELECT 1 FROM jsonb_array_elements(variants) AS v
      WHERE v->>'channel' = 'whatsapp' AND v->>'providerTemplateId' LIKE ${suffix}
    )`)
  let moved = 0
  for (const row of rows) {
    for (const variant of parseMessageTemplateVariants(row.variants, row.id)) {
      if (variant.channel !== 'whatsapp') continue
      if (parseProviderTemplateRef(variant.providerTemplateId ?? '')?.templateId !== event.templateId) continue
      if (await moveVariantStanding(prisma, { id: variant.id, approvalState: variant.approvalState, templateId: row.id },
        event.state, event.reason, now)) moved += 1
    }
  }
  return moved
}

/** How often each waiting variant is asked about; the timer itself runs every minute. */
export const WHATSAPP_POLL_INTERVAL_MS = 10 * 60_000
const POLL_BATCH = 25

/**
 * The poll: variants still waiting on the provider — submitted, or paused
 * and possibly reinstated — that nobody asked about for ten minutes. The
 * claim stamps `updatedAt` under `SKIP LOCKED`, so every API replica may run
 * it and no two ask about the same variant; the asking happens outside the
 * claim's transaction.
 */
export const pollWhatsAppTemplates = async (
  prisma: PrismaClient,
  client: WhatsAppTemplateClient,
  now: Date = new Date(),
): Promise<{ asked: number; moved: number; failed: number }> => {
  const due = new Date(now.getTime() - WHATSAPP_POLL_INTERVAL_MS)
  const claimed = await prisma.$transaction(async (tx) => {
    const templates = await tx.$queryRaw<Array<{ id: string; variants: unknown }>>(Prisma.sql`
      SELECT id::text AS id, variants FROM message_templates
      WHERE EXISTS (
        SELECT 1 FROM jsonb_array_elements(variants) AS v
        WHERE v->>'channel' = 'whatsapp'
          AND v->>'approvalState' IN ('submitted', 'paused')
          AND v->>'providerTemplateId' IS NOT NULL
          AND (v->>'updatedAt')::timestamptz <= ${due}
      )
      ORDER BY updated_at, id
      LIMIT ${POLL_BATCH}
      FOR UPDATE SKIP LOCKED`)
    const picked: Array<{ templateId: string; id: string; approvalState: string; providerTemplateId: string }> = []
    for (const tpl of templates) {
      if (picked.length >= POLL_BATCH) break
      const variants = parseMessageTemplateVariants(tpl.variants, tpl.id)
      let touched = false
      const next = variants.map((v) => {
        if (picked.length < POLL_BATCH
          && v.channel === 'whatsapp'
          && (v.approvalState === 'submitted' || v.approvalState === 'paused')
          && v.providerTemplateId
          && v.updatedAt <= due) {
          picked.push({
            templateId: tpl.id,
            id: v.id,
            approvalState: v.approvalState,
            providerTemplateId: v.providerTemplateId,
          })
          touched = true
          return { ...v, updatedAt: now }
        }
        return v
      })
      if (touched) {
        await tx.messageTemplate.update({
          where: { id: tpl.id },
          data: { variants: serializeMessageTemplateVariants(next) },
        })
      }
    }
    return picked
  })
  let moved = 0
  let failed = 0
  for (const row of claimed) {
    const ref = parseProviderTemplateRef(row.providerTemplateId)
    try {
      if (!ref) throw new Error('Unreadable provider reference')
      const standing = await client.read(ref)
      const state = approvalStateForProvider(standing.status)
      if (state && await moveVariantStanding(prisma, { approvalState: row.approvalState, id: row.id, templateId: row.templateId }, state,
        standing.reason, now)) moved += 1
    } catch { failed += 1 }
  }
  return { asked: claimed.length, failed, moved }
}
