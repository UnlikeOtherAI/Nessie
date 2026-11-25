import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { lockSmsNumber, SmsDomainError, type SmsDomainDeps } from './sms-domain.js'
import { smsProviderRequest, smsSid, SmsE164, SmsInboundSender, SmsProviderError } from './sms-provider-request.js'
import { smsMessageSid } from './sms-provider-media.js'
import { captureSmsReceipt } from './sms-receipt-intake.js'
import { refreshSmsNumberReadiness } from './sms-number-readiness.js'

const Message = z.object({ sid: smsMessageSid, account_sid: smsSid('AC'), from: SmsInboundSender, to: SmsE164,
  direction: z.string(), body: z.string().nullable(), num_media: z.string().regex(/^\d+$/),
  date_created: z.string().refine((value) => Number.isFinite(Date.parse(value))) })
const Page = z.object({ messages: z.array(Message), next_page_uri: z.string().nullable() })
const Cursor = z.object({ checkedAt: z.string().datetime(), inboxVersion: z.literal(1).optional() })

/** Provider-authenticated catch-up uses the webhook's existing allocation/time attribution and dedupe. */
export const recoverSmsInboundMessages = async (deps: SmsDomainDeps, numberId: string) => {
  const number = await deps.prisma.smsNumber.findUniqueOrThrow({ where: { id: numberId }, include: {
    allocations: { where: { endedAt: null } },
  } })
  const allocation = number.allocations[0]
  const acquisition = await deps.prisma.smsOperation.findFirst({ where: { numberId, kind: 'acquire', state: 'succeeded' } })
  if (number.smsCapable === false || number.accountSid !== deps.provider.config.accountSid
    || !number.providerSid || !allocation
    || !acquisition || number.allocations.length !== 1 || !['setup', 'active', 'paused'].includes(number.status)) {
    throw new SmsDomainError('NUMBER_UNAVAILABLE')
  }
  const cursor = await deps.prisma.smsOperation.findFirst({ where: { numberId, kind: 'inbound_sync' },
    orderBy: { createdAt: 'desc' } })
  const checkedAt = (deps.now?.() ?? new Date()).toISOString()
  // The first pass after passive delivery ships revisits the allocation, even if an old
  // successful sync advanced past a missing message. Later passes keep the overlap window.
  const checkpoint = cursor ? Cursor.parse(cursor.input) : null
  const previous = checkpoint?.inboxVersion === 1 ? checkpoint.checkedAt : allocation.startedAt.toISOString()
  // Personal ownership changes in-place. Without historical owner proof, never attribute
  // an older provider-only message to the new owner (or to a subsequently shared team).
  const ownerChange = await deps.prisma.auditLog.findFirst({ where: { resourceId: number.id,
    resourceType: 'sms', action: 'sms.number.owner', outcome: 'success' },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  const since = new Date(Math.max(allocation.startedAt.getTime(), Date.parse(previous) - 60_000,
    ownerChange ? ownerChange.createdAt.getTime() + 1000 : 0))
  const base = `/2010-04-01/Accounts/${smsSid('AC').parse(number.accountSid)}/Messages.json`
  let path: string | null = base + '?' + new URLSearchParams({ To: number.number,
    'DateSent>': since.toISOString().slice(0, 10), PageSize: '100' })
  let captured = 0
  for (let page = 0; path && page < 10; page++) {
    const response = Page.parse(await smsProviderRequest(deps.provider, 'api-messaging', path))
    for (const message of response.messages) {
      if (message.account_sid !== number.accountSid || message.to !== number.number) {
        throw new SmsProviderError('RECEIPT_MISMATCH')
      }
      if (message.direction !== 'inbound' || Date.parse(message.date_created) < since.getTime()) continue
      // History authenticates delivery to the recipient, never a human sender or agent wake.
      const fields: Record<string, string> = { AccountSid: message.account_sid, MessageSid: message.sid,
        From: message.from, To: message.to, Body: message.body ?? '', NumMedia: message.num_media, nessieRecovered: 'true' }
      if (message.num_media !== '0') {
        const media = z.object({ media_list: z.array(z.object({ sid: smsSid('ME'), account_sid: smsSid('AC'),
          parent_sid: smsMessageSid, content_type: z.string() })).max(10), next_page_uri: z.null() }).parse(
          await smsProviderRequest(deps.provider, 'api-messaging', base.replace('/Messages.json',
            '/Messages/' + message.sid + '/Media.json') + '?PageSize=100'))
        if (media.media_list.length !== Number(message.num_media)) throw new SmsProviderError('MEDIA_LIST_INCOMPLETE')
        media.media_list.forEach((item, index) => {
          if (item.account_sid !== number.accountSid || item.parent_sid !== message.sid) {
            throw new SmsProviderError('RECEIPT_MISMATCH')
          }
          fields['MediaUrl' + index] = 'https://api.twilio.com' + base.replace('/Messages.json',
            '/Messages/' + message.sid + '/Media/' + item.sid)
          fields['MediaContentType' + index] = item.content_type
        })
      }
      await captureSmsReceipt(deps.prisma, { kind: 'inbound', accountSid: number.accountSid, allocationId: allocation.id,
        fields,
        readInboundCreation: async () => new Date(message.date_created) })
      captured++
    }
    path = response.next_page_uri
    if (path && (!path.startsWith(base + '?') || path.includes('#'))) {
      throw new SmsProviderError('MESSAGE_HISTORY_CURSOR_INVALID')
    }
  }
  if (path) throw new SmsProviderError('MESSAGE_HISTORY_INCOMPLETE')
  await deps.prisma.$transaction(async (tx) => {
    await lockSmsNumber(tx, numberId)
    const current = await tx.smsAllocation.findUniqueOrThrow({ where: { id: allocation.id } })
    if (current.endedAt) throw new SmsDomainError('NUMBER_CHANGED')
    const existing = await tx.smsOperation.findFirst({ where: { numberId, kind: 'inbound_sync' } })
    if (existing) await tx.smsOperation.update({ where: { id: existing.id },
      data: { input: { checkedAt, inboxVersion: 1 } } })
    else await tx.smsOperation.create({ data: { numberId, organizationId: number.organizationId,
      actorUserId: acquisition.actorUserId, key: randomUUID(), kind: 'inbound_sync', state: 'active',
      input: { checkedAt, inboxVersion: 1 } } })
  })
  return { captured }
}

/** Webhooks deliver immediately; this bounded sweep recovers gaps during setup, downtime and response loss. */
export const sweepSmsInboundRecovery = async (deps: SmsDomainDeps, options: {
  limit?: number; log?: (numberId: string, error: unknown) => void
} = {}) => {
  const due = await deps.prisma.smsNumber.findMany({ where: {
    smsCapable: true, accountSid: deps.provider.config.accountSid,
    providerSid: { not: null }, status: { in: ['setup', 'active', 'paused'] },
    allocations: { some: { endedAt: null } },
    NOT: { operations: { some: { kind: 'inbound_sync', updatedAt: {
      gt: new Date((deps.now?.() ?? new Date()).getTime() - 60_000) } } } },
  }, orderBy: { updatedAt: 'asc' }, take: options.limit ?? 20, select: { id: true } })
  let recovered = 0
  for (const { id } of due) {
    // Outbound verification can fail independently; incoming history must still recover.
    try { await refreshSmsNumberReadiness(deps, id) } catch (error) { options.log?.(id, error) }
    try { await recoverSmsInboundMessages(deps, id); recovered++ } catch (error) { options.log?.(id, error) }
  }
  return { due: due.length, recovered }
}
