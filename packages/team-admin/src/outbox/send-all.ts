import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority } from '@nessie/runtime'
import {
  OutboxChannelSchema,
  type AuthorizedActionContext,
  type OutboxSendAllInput,
  type OutboxSendAllResult,
} from '@nessie/schemas'

import { hasEmailBodyMedia } from '../email-body-media.js'
import { OutboxError, type OutboxScope } from './errors.js'
import { outboxEmailAddressingFor, outboxEmailRecipients, outboxSenderIdFor } from './email-addressing.js'
import { checkReviewedRecipients } from './followup-transport.js'
import { outboxMessageFor } from './message.js'
import { classifyOutboxSenderPacing, planOutboxSendAllOffsets, type OutboxSenderPacingKind } from './pacing.js'
import { listOutboxItems } from './reads.js'
import { lockOutboxItem, outboxAnswerableItems, outboxSendableEndpoints } from './rows.js'
import { enqueueOutboxSend, type OutboxAuthorityCapture } from './schedule.js'

export type OutboxSendAllExecution = OutboxSendAllResult & {
  itemIds: string[]
}

/**
 * Queue the confirmed revisions still in `to_review` or `scheduled` for paced
 * delivery through the existing `outbox.send` worker. Items with an agent
 * (`with_agent`), non-sendable items, or items with invalid recipients/media
 * are never queued and are counted in `skipped`.
 */
export const scheduleOutboxSendAll = async (
  prisma: PrismaClient,
  scope: OutboxScope,
  input: OutboxSendAllInput & {
    actor: AuthorizedActionContext
    now?: Date
    random?: () => number
    admitItem?: (row: { id: string; channel: string; body: string; endpointId: string }) => Promise<boolean>
  },
  capture: OutboxAuthorityCapture = captureSavedActorAuthority,
): Promise<OutboxSendAllExecution> => {
  const now = input.now ?? new Date()
  const confirmed = new Map(input.confirmed.map(({ id, expectedRevision }) => [id, expectedRevision]))
  const page = await listOutboxItems(prisma, scope, {
    view: input.view,
    ...(input.mine ? { mine: 'true' as const } : {}),
    ...(input.request ? { request: input.request } : {}),
    ...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
    ...(input.unsent ? { unsent: 'true' as const } : {}),
  }, { onlyIds: [...confirmed.keys()] })
  // Exclude stale drafts before media admission can publish anything. The
  // existing row lock checks this revision again before scheduling.
  const rows = page.rows.filter(row => confirmed.get(row.id) === row.revision)

  if (rows.length === 0) {
    return { queued: 0, skipped: confirmed.size, pacing: 'mailbox', estimatedSeconds: 0, itemIds: [] }
  }

  const [sendable, answerable] = await Promise.all([
    outboxSendableEndpoints(prisma, scope, rows.map((row) => outboxSenderIdFor(row))),
    outboxAnswerableItems(prisma, scope, rows.map((row) => row.id)),
  ])

  const candidates = rows.filter((row) => {
    if (row.status !== input.view) return false
    if (!answerable.has(row.id) || !sendable.has(outboxSenderIdFor(row))) return false
    if (!row.body.trim()) return false
    if (row.channel === 'email' && !(row.subject ?? '').trim()) return false
    return true
  })

  if (candidates.length === 0) {
    return { queued: 0, skipped: confirmed.size, pacing: 'mailbox', estimatedSeconds: 0, itemIds: [] }
  }

  const senderIds = [...new Set(candidates.map((row) => outboxSenderIdFor(row)))]
  const endpointMeta = await prisma.commsEndpoint.findMany({
    where: { id: { in: senderIds }, organizationId: scope.organizationId, teamId: scope.teamId },
    select: {
      id: true,
      gmailProviderAccountId: true,
      mailboxConnection: { select: { smtpHost: true } },
    },
  })
  const metaByEndpoint = new Map(endpointMeta.map((ep) => [ep.id, ep]))

  // Group candidates by sender endpoint so multiple accounts pace independently.
  const bySender = new Map<string, typeof candidates>()
  for (const row of candidates) {
    const endpointId = outboxSenderIdFor(row)
    const bucket = bySender.get(endpointId) ?? []
    bucket.push(row)
    bySender.set(endpointId, bucket)
  }

  const captured = await prisma.$transaction((tx) => capture(tx, scope, input.actor))
  if (captured.decision.status !== 'allowed' || !captured.origin) {
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Your current sign-in could not authorize a later send')
  }
  const capturedOrigin = captured.origin

  const pacingKinds = new Set<OutboxSenderPacingKind>()
  const queuedIds: string[] = []
  let maxOffsetMs = 0

  for (const [endpointId, group] of bySender) {
    const channel = OutboxChannelSchema.parse(group[0]!.channel)
    const meta = metaByEndpoint.get(endpointId)
    const kind = classifyOutboxSenderPacing({
      channel,
      gmailProviderAccountId: meta?.gmailProviderAccountId,
      smtpHost: meta?.mailboxConnection?.smtpHost,
    })
    const offsets = planOutboxSendAllOffsets(group.length, { channel, kind, random: input.random })
    let queuedInGroup = 0

    for (const candidate of group) {
      if (input.admitItem) {
        const admitted = await input.admitItem({
          id: candidate.id,
          channel: candidate.channel,
          body: candidate.body,
          endpointId,
        }).catch(() => false)
        if (!admitted) continue
      }

      const offsetMs = offsets[queuedInGroup] ?? offsets[offsets.length - 1] ?? 1_000
      const sendAt = new Date(now.getTime() + offsetMs)
      try {
        const scheduled = await prisma.$transaction(async (tx) => {
          const row = await lockOutboxItem(tx, scope, candidate.id)
          if (row.status !== input.view || row.revision !== candidate.revision) return false
          const message = {
            body: row.body,
            ...(row.channel === 'email' ? {
              subject: row.subject ?? '',
              trackOpens: row.trackOpens,
              ...(row.emailTo != null ? { to: row.emailTo } : {}),
              ...(row.emailCc != null ? { cc: row.emailCc } : {}),
              ...(row.emailSenderEndpointId ? { senderEndpointId: row.emailSenderEndpointId } : {}),
            } : {}),
          }
          const words = outboxMessageFor(OutboxChannelSchema.parse(row.channel), message)
          const addressing = await outboxEmailAddressingFor(tx, scope, row, message)
          const recipients = addressing && outboxEmailRecipients(addressing, row.recipientAddress)
          const resolvedEndpointId = addressing?.emailSenderEndpointId ?? row.endpointId
          await checkReviewedRecipients(tx, row, scope.userId, resolvedEndpointId, recipients)
          if (!(await outboxSendableEndpoints(tx, scope, [resolvedEndpointId])).has(resolvedEndpointId)) {
            return false
          }
          const scheduleId = randomUUID()
          await tx.outboxItem.update({
            where: { id: row.id },
            data: {
              ...addressing,
              contentAuthorId: scope.userId,
              contentAuthorKind: 'person',
              contentSession: null,
              ...(recipients ? { emailTo: recipients.to.join(', '), emailCc: recipients.cc.join(', ') } : {}),
              emailMediaRequired: row.channel === 'email' && hasEmailBodyMedia(words.body),
              emailMediaClaimKey: null,
              trackOpens: row.trackOpens,
              body: words.body,
              failedAt: null,
              failureCode: null,
              revision: { increment: 1 },
              scheduleAuthority: capturedOrigin,
              scheduleId,
              scheduledByUserId: scope.userId,
              scheduledFor: sendAt,
              status: 'scheduled',
              subject: words.subject,
            },
          })
          await enqueueOutboxSend(tx, { attempt: 'send-all', availableAt: sendAt, itemId: row.id, scheduleId })
          return true
        })
        if (scheduled) {
          queuedIds.push(candidate.id)
          queuedInGroup += 1
          pacingKinds.add(kind)
          if (offsetMs > maxOffsetMs) maxOffsetMs = offsetMs
        }
      } catch {
        // Individual item validation/suppression/conflict skips just that item.
      }
    }
  }

  const pacing: OutboxSendAllResult['pacing'] = pacingKinds.size > 1
    ? 'mixed'
    : pacingKinds.has('relay')
      ? 'relay'
      : 'mailbox'

  return {
    queued: queuedIds.length,
    skipped: confirmed.size - queuedIds.length,
    pacing,
    estimatedSeconds: queuedIds.length > 0 ? Math.ceil(maxOffsetMs / 1000) : 0,
    itemIds: queuedIds,
  }
}
