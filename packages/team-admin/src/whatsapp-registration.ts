import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prepareWhatsAppManager, WhatsAppConnectError } from './whatsapp-connect-authority.js'
import { whatsappSessionScope } from './whatsapp-connect.js'
import { ensureWhatsAppAccount } from './whatsapp-registration-account.js'
import { assertWhatsAppSenderBinding, type WhatsAppSenderBinding } from './whatsapp-provider.js'
import type { WhatsAppRuntime } from './whatsapp-runtime.js'
import { TwilioProviderError } from './twilio-provider-request.js'

export const whatsappSenderCallbacks = (origin: string, senderId: string) => ({
  inboundUrl: `${origin}/api/comms/webhooks/whatsapp/${senderId}/inbound`,
  statusUrl: `${origin}/api/comms/webhooks/whatsapp/${senderId}/status`,
})

export const reconcileWhatsAppSender = async (runtime: WhatsAppRuntime, id: string): Promise<void> => {
  if (runtime.provider.closed) return
  const { prisma } = runtime
  const row = await prisma.commsWhatsAppSender.findUnique({ where: { id }, include: { session: true, business: true } })
  if (!row || row.state === 'failed' || row.session.state !== 'registering') return
  const leaseId = randomUUID()
  const now = new Date()
  let creating = false
  const consume = async (tx: Prisma.TransactionClient,
    check: Awaited<ReturnType<typeof prepareWhatsAppManager>>) => {
    await tx.$queryRaw`SELECT id FROM comms_whatsapp_connect_sessions WHERE id = ${row.sessionId}::uuid FOR UPDATE`
    const session = await tx.commsWhatsAppConnectSession.findUniqueOrThrow({ where: { id: row.sessionId } })
    if (session.state !== 'registering') throw new WhatsAppConnectError('AUTHORITY_REQUIRED', 403)
    await check(tx, session.authorizationOrigin)
  }
  try {
    const authorize = await prepareWhatsAppManager(prisma, whatsappSessionScope(row.session),
      row.session.authorizationOrigin, runtime.humanAuthority)
    const claimed = await prisma.$transaction(async tx => {
      await consume(tx, authorize)
      return tx.commsWhatsAppSender.updateMany({ where: { id,
        OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
      data: { leaseId, leaseUntil: new Date(now.getTime() + 180_000), checkedAt: now, failureCode: null } })
    })
    if (!claimed.count) return
    const account = await ensureWhatsAppAccount(runtime, row.business)
    if (!account) return
    const credential = { accountSid: account.sid, authToken: account.auth_token }
    if (!row.session.metaDisplayName) throw new WhatsAppConnectError('SIGNUP_NOT_AUTHORIZED', 403)
    const binding: WhatsAppSenderBinding = { phoneNumber: row.phoneNumber, wabaId: row.business.wabaId,
      displayName: row.session.metaDisplayName, ...whatsappSenderCallbacks(runtime.publicOrigin, row.id) }
    let sender = row.providerSenderSid ? await runtime.provider.readSender(credential, row.providerSenderSid)
      : await runtime.provider.findSender(credential, binding)
    if (!sender && !row.createAttemptedAt && runtime.admitNew) {
      // Re-admit just before the second external effect; account provisioning may have waited on Meta/Twilio.
      const current = await prepareWhatsAppManager(prisma, whatsappSessionScope(row.session),
        row.session.authorizationOrigin, runtime.humanAuthority)
      const admitted = await prisma.$transaction(async tx => {
        await consume(tx, current)
        return tx.commsWhatsAppSender.updateMany({ where: { id, leaseId, createAttemptedAt: null },
          data: { createAttemptedAt: new Date(), state: 'creating' } })
      })
      if (!admitted.count) return
      creating = true
      sender = await runtime.provider.createSender(credential, binding)
    }
    if (!sender) {
      await prisma.commsWhatsAppSender.updateMany({ where: { id, leaseId },
        data: { state: 'uncertain', failureCode: 'SENDER_CREATE_UNCONFIRMED' } })
      return
    }
    assertWhatsAppSenderBinding(sender, binding)
    await prisma.commsWhatsAppSender.updateMany({ where: { id, leaseId },
      data: { providerSenderSid: sender.sid, providerStatus: sender.status, state: 'pending' } })
    if (sender.status !== 'ONLINE') return
    try { assertWhatsAppSenderBinding(sender, binding, true) } catch (error) {
      if (!(error instanceof TwilioProviderError) || error.code !== 'CALLBACK_BINDING_MISMATCH') throw error
      if (!runtime.admitNew) return
      sender = await runtime.provider.configureSender(credential, sender.sid, binding)
      if (sender.status !== 'ONLINE') return
    }
    assertWhatsAppSenderBinding(sender, binding, true)
    const finalize = await prepareWhatsAppManager(prisma, whatsappSessionScope(row.session),
      row.session.authorizationOrigin, runtime.humanAuthority)
    await prisma.$transaction(async tx => {
      await consume(tx, finalize)
      const current = await tx.commsWhatsAppSender.findFirst({ where: { id, leaseId } })
      if (!current) return
      let endpointId = current.endpointId
      if (!endpointId) {
        const endpoint = await tx.commsEndpoint.create({ data: {
          organizationId: row.organizationId, teamId: row.teamId, provider: 'whatsapp',
          externalAccountId: `${account.sid}:${sender.sid}`, label: row.session.displayName, address: row.phoneNumber,
          // Paid sending is admitted separately by UOA; provider registration never grants it.
          status: 'read_only', syncHealthCode: 'healthy', lastReconciledAt: new Date(),
          grants: { create: { userId: row.session.userId, grantedByUserId: row.session.userId, role: 'manager' } },
        } })
        endpointId = endpoint.id
        await tx.commsActivity.create({ data: { organizationId: row.organizationId, endpointId,
          actorUserId: row.session.userId, kind: 'endpoint_enrolled', detail: { provider: 'whatsapp' } } })
      }
      await tx.commsWhatsAppSender.updateMany({ where: { id, leaseId }, data: {
        endpointId, providerStatus: sender.status, state: 'online', failureCode: null,
      } })
    })
  } catch (error) {
    if (error instanceof WhatsAppConnectError) {
      await prisma.commsWhatsAppSender.updateMany({ where: { id },
        data: { failureCode: 'AUTHORITY_REQUIRED', checkedAt: new Date() } })
      return
    }
    if (error instanceof TwilioProviderError) {
      // A failed read never proves an earlier create failed. Keep its original attempt identity.
      await prisma.commsWhatsAppSender.updateMany({ where: { id, leaseId }, data: {
        ...(creating && !error.uncertain ? { state: 'failed' }
          : error.uncertain || row.createAttemptedAt ? { state: 'uncertain' } : {}), failureCode: error.code,
      } })
      return
    }
    throw error
  } finally {
    await prisma.commsWhatsAppSender.updateMany({ where: { id, leaseId },
      data: { leaseId: null, leaseUntil: null } })
  }
}

/** The row leases fence replicas. The sweep survives page closure and API restarts. */
export const sweepWhatsAppRegistrations = async (runtime: WhatsAppRuntime) => {
  const due = await runtime.prisma.commsWhatsAppSender.findMany({ where: { state: { not: 'failed' },
    OR: [{ checkedAt: null }, { state: { not: 'online' }, checkedAt: { lt: new Date(Date.now() - 30_000) } },
      { state: 'online', checkedAt: { lt: new Date(Date.now() - 300_000) } }] },
  orderBy: { checkedAt: { sort: 'asc', nulls: 'first' } }, take: 5, select: { id: true } })
  for (const row of due) {
    if (runtime.provider.closed) break
    await reconcileWhatsAppSender(runtime, row.id)
  }
  return { checked: due.length }
}

