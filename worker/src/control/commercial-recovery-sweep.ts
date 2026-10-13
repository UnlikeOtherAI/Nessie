import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  commercialClientFor, publishMessageEnvelope, type createCommercialClient, type PgRealtimeTransport,
} from '@nessie/runtime'
import { createUoaSmsRuntime, resolveCommsSmsRuntime } from '@nessie/team-admin'
import { parseOrganizationId, parseUserId, parseThreadId, parseChannelId } from '@nessie/schemas'
import {
  deliverCommercialNotice, markCommercialAcknowledged, resolveCommercialRecipient,
  type CommercialReceipt,
} from './commercial-delivery.js'
import { recoverCommercialPhoneRelease, type CommercialPhoneDeps } from './commercial-phone-release.js'
import { synchronizeCommercialStorage } from './commercial-storage-sync.js'

export type CommercialRecoveryDeps = {
  prisma: PrismaClient
  authority?: ReturnType<typeof createCommercialClient>
  realtimeTransport?: Pick<PgRealtimeTransport, 'publishWs'>
  resolveRecipient?: typeof resolveCommercialRecipient
  phone?: Omit<CommercialPhoneDeps, 'prisma' | 'authority'>
}

/** Each tenant keeps its due position across restart; failed tenants do not starve later ones. */
export const sweepCommercialRecovery = async (
  deps: CommercialRecoveryDeps, options: { limit?: number; organizationIds?: readonly string[] } = {},
): Promise<number> => {
  const { prisma } = deps
  if (options.organizationIds?.length === 0) return 0
  const ids = options.organizationIds?.map(id => Prisma.sql`${id}::uuid`)
  const authority = deps.authority ?? commercialClientFor(prisma)
  await prisma.$executeRaw(Prisma.sql`INSERT INTO commercial_work_state (organization_id)
    SELECT id FROM organizations WHERE external_org_id IS NOT NULL
    ${ids ? Prisma.sql`AND id IN (${Prisma.join(ids)})` : Prisma.empty}
    ON CONFLICT (organization_id) DO NOTHING`)
  const token = randomUUID()
  const limit = Math.max(1, Math.min(options.limit ?? 5, 20))
  const claimed = await prisma.$queryRaw<Array<{ organization_id: string; external_org_id: string }>>(Prisma.sql`
    WITH due AS (SELECT w.organization_id FROM commercial_work_state w
      JOIN organizations o ON o.id = w.organization_id WHERE o.external_org_id IS NOT NULL
      AND w.next_poll_at <= NOW() AND (w.lease_until IS NULL OR w.lease_until <= NOW())
      ${ids ? Prisma.sql`AND w.organization_id IN (${Prisma.join(ids)})` : Prisma.empty}
      ORDER BY w.next_poll_at, w.organization_id FOR UPDATE OF w SKIP LOCKED LIMIT ${limit})
    UPDATE commercial_work_state w SET lease_token = ${token}::uuid,
      lease_until = NOW() + INTERVAL '5 minutes', next_poll_at = NOW() + INTERVAL '1 minute'
    FROM due, organizations o WHERE w.organization_id = due.organization_id AND o.id = w.organization_id
    RETURNING w.organization_id, o.external_org_id`)
  for (const org of claimed) {
    try {
      // Storage outage must not suppress overdue-payment delivery (or vice versa).
      await synchronizeCommercialStorage(prisma, authority, org.organization_id, org.external_org_id)
        .catch(() => { console.error('[worker.commercial-recovery] storage authority unavailable') })
      const events = await authority.events(org.external_org_id)
      for (const event of events.events) {
        if (event.stage === 'release_due') {
          if (deps.phone) await recoverCommercialPhoneRelease({ ...deps.phone, prisma, authority },
            org.organization_id, org.external_org_id, event)
            .catch(() => { console.error('[worker.commercial-recovery] phone operation retained') })
          continue
        }
        for (const recipientSub of event.recipient_user_ids) {
          try {
          const recipient = await (deps.resolveRecipient ?? resolveCommercialRecipient)(
            prisma, org.organization_id, recipientSub)
          if (!recipient) continue
          // A fresh feed is the COMMERCIAL_WORKER current-owner/admin check, including revocation.
          const fresh = (await authority.events(org.external_org_id)).events.find(row =>
            row.event_id === event.event_id && row.recipient_user_ids.includes(recipientSub))
          if (!fresh) continue
          const receipts = await deliverCommercialNotice(prisma, org.organization_id, fresh, recipientSub, recipient)
          await announceCommercialReceipts(deps, org.organization_id, recipient.userId, receipts)
          for (const receipt of receipts) {
            if (receipt.acknowledged || !fresh.channels.includes(receipt.channel)) continue
            await authority.acknowledge({ product: 'nessie', organisation_id: org.external_org_id,
              event_id: fresh.event_id, recipient_user_id: recipientSub,
              channel: receipt.channel, receipt_id: receipt.receiptId })
            await markCommercialAcknowledged(prisma, org.organization_id, fresh,
              recipientSub, receipt.channel, receipt.receiptId)
          }
          } catch { console.error('[worker.commercial-recovery] recipient delivery retained') }
        }
      }
      // Resume exact provider operations even when UOA has retired the original event.
      if (deps.phone) {
        const pending = await prisma.$queryRaw<Array<{ incident_id: string; resource_id: string }>>`
          SELECT input->'commercial'->>'incidentId' AS incident_id,
            input->'commercial'->>'resourceId' AS resource_id FROM sms_operations
          WHERE organization_id = ${org.organization_id}::uuid AND kind = 'release'
            AND state <> 'succeeded' AND input ? 'commercial'
            AND updated_at <= NOW() - INTERVAL '1 minute'
          ORDER BY updated_at, id LIMIT 10`
        for (const release of pending) await recoverCommercialPhoneRelease({ ...deps.phone, prisma, authority },
          org.organization_id, org.external_org_id, { category: 'phone', stage: 'release_due', ...release })
          .catch(() => { console.error('[worker.commercial-recovery] provider receipt recovery retained') })
      }
    } catch {
      console.error('[worker.commercial-recovery] authority or delivery unavailable; durable work retained')
    } finally {
      await prisma.$executeRaw`UPDATE commercial_work_state SET lease_token = NULL, lease_until = NULL
        WHERE organization_id = ${org.organization_id}::uuid AND lease_token = ${token}::uuid`
    }
  }
  return claimed.length
}

const announceCommercialReceipts = async (
  deps: CommercialRecoveryDeps, organizationId: string, userId: string, receipts: CommercialReceipt[],
): Promise<void> => {
  if (!deps.realtimeTransport) return
  const realtime = deps.realtimeTransport
  // Private recipient-only events. A missed event is retried using the same durable transport key.
  const scopes = [{ kind: 'user' as const, organizationId: parseOrganizationId(organizationId),
    userId: parseUserId(userId) }]
  for (const receipt of receipts) {
    try {
      if (receipt.channel === 'alert') {
        const alert = await deps.prisma.userAlert.findUniqueOrThrow({ where: { id: receipt.receiptId } })
        await realtime.publishWs(scopes, { event: 'alert.created',
          idempotencyKey: `commercial:alert:${receipt.receiptId}`, data: {
            userId: parseUserId(userId), kind: alert.kind, createdAt: alert.createdAt.toISOString(),
            ...(alert.threadId ? { threadId: parseThreadId(alert.threadId) } : {}),
            ...(alert.channelId ? { channelId: parseChannelId(alert.channelId) } : {}),
          } })
      } else {
        const message = await deps.prisma.message.findUniqueOrThrow({ where: { id: receipt.receiptId },
          include: { thread: { select: { channelId: true } } } })
        await publishMessageEnvelope(realtime, scopes, {
          channelId: message.thread.channelId, threadId: message.threadId,
          message: { ...message, restricted: true },
        }, { idempotencyKey: `commercial:message:${receipt.receiptId}` })
      }
    } catch { console.error('[worker.commercial-recovery] committed notice realtime unavailable') }
  }
}

/** Machine-only maintenance. Customer doors are the bell, own PA, billing, and phone surfaces. */
export const startCommercialRecoverySweep = (deps: CommercialRecoveryDeps & {
  abortSignal: AbortSignal,
}): (() => void) => {
  const sms = resolveCommsSmsRuntime({ prisma: deps.prisma, env: process.env, warn: () => undefined })
  const smsAuthority = createUoaSmsRuntime()
  const phone = deps.phone ?? (sms && smsAuthority
    ? { provider: sms.provider, endNumberBilling: smsAuthority.endNumber } : undefined)
  let running = false
  const tick = () => {
    if (running || deps.abortSignal.aborted) return
    running = true
    void sweepCommercialRecovery({ ...deps, phone })
      .catch(() => { console.error('[worker.commercial-recovery] sweep unavailable') })
      .finally(() => { running = false })
  }
  const timer = setInterval(tick, 15_000)
  return () => clearInterval(timer)
}
