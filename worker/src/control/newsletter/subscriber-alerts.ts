import { randomUUID } from 'node:crypto'
import { Prisma, type OperationReceipt, type PrismaClient } from '@prisma/client'
import { MailDialError, SmtpError } from '@nessie/agent-mail'
import { buildVisibleAgentWhere, OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { type EncryptionKeyRingInput, type HumanAuthorityAdmission } from '@nessie/runtime'
import { ensurePersonalAssistantHomeInTransaction, resolveAgentConversation, type LivePersonDisplayResolver } from '@nessie/team-admin'

import { persistScheduledAgentMessage } from '../scheduled-message.js'
import { prepareSubscriberAlertAuthority, consumeSubscriberAlertAuthority, subscriberRecipientAddress }
  from './subscriber-authority.js'

import { deliverFromMailbox, mailboxDomainOf, readMailboxFailure,
  type MailboxMessageDeliver } from './mailbox-send.js'
import { resolveNewsletterSender } from './sender.js'
import { nextSubscriberAlertSlot, subscriberAlertWindowOpen,
  subscriberNotificationMode } from './subscriber-alert-time.js'

type Channel = 'notification' | 'email'
type Cadence = 'immediate' | 'daily' | 'weekly'
const BATCH = 20
const preferenceSelect = {
  actorContext: true, agentId: true, cadence: true, channel: true, digestThrough: true, id: true, nextDigestAt: true,
  organizationId: true, startedAt: true, teamId: true, timezone: true, userId: true,
} satisfies Prisma.NewsletterSubscriberAlertPreferenceSelect
type Preference = Prisma.NewsletterSubscriberAlertPreferenceGetPayload<{ select: typeof preferenceSelect }>

const channelOf = (value: string): Channel | null =>
  value === 'notification' || value === 'email' ? value : null
const cadenceOf = (value: string): Cadence | null =>
  value === 'immediate' || value === 'daily' || value === 'weekly' ? value : null

const nextDigestSlot = (after: Date, timezone: string, channel: Channel,
  preferenceId: string, cadence: 'daily' | 'weekly'): Date =>
  nextSubscriberAlertSlot(new Date(after.getTime() + 20 * 60 * 60_000),
    timezone, channel, preferenceId, cadence)

/** One event creates at most one immediate delivery for each then-subscribed member. */
export const materializeSubscriberAlerts = async (prisma: PrismaClient): Promise<number> => {
  const rawEvents = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_EVENT,
      status: 'pending',
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: BATCH,
    select: { createdAt: true, id: true, organizationId: true, scopeId: true, operationKey: true },
  })
  const events = rawEvents.flatMap((row) => row.id && row.organizationId ? [{
    id: row.id,
    createdAt: row.createdAt,
    organizationId: row.organizationId,
    teamId: row.scopeId,
    operationKey: row.operationKey,
  }] : [])
  for (const event of events) {
    await prisma.$transaction(async (tx) => {
      const preferences = await tx.newsletterSubscriberAlertPreference.findMany({
        where: { teamId: event.teamId, cadence: 'immediate', channel: { in: ['notification', 'email'] },
          startedAt: { lte: event.createdAt } },
        select: preferenceSelect,
      })
      await tx.operationReceipt.createMany({
        data: preferences.flatMap((preference) => {
          const channel = channelOf(preference.channel)
          if (!channel) return []
          const dueAt = channel === 'notification'
            && subscriberAlertWindowOpen(event.createdAt, preference.timezone, 'notification')
            ? event.createdAt
            : nextSubscriberAlertSlot(event.createdAt, preference.timezone, channel,
              `${preference.id}:${event.id}`)
          return [{
            scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
            scopeId: preference.id,
            operationKey: `event:${event.id}`,
            id: randomUUID(),
            organizationId: preference.organizationId,
            status: 'pending',
            expiresAt: dueAt,
            payload: {
              eventId: event.id,
              cadence: 'immediate',
              channel,
              windowEnd: null,
              count: 1,
              latestEventId: event.id,
              claimedAt: null,
              deliveredAt: null,
            },
          }]
        }),
        skipDuplicates: true,
      })
      await tx.operationReceipt.updateMany({
        where: {
          scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_EVENT,
          scopeId: event.teamId,
          operationKey: event.operationKey,
          status: 'pending',
        },
        data: { status: 'materialized', expiresAt: new Date() },
      })
    })
  }
  return events.length
}

/**
 * A digest is one window per member. The cursor moves in the same transaction
 * as the delivery receipt; retries cannot count a subscriber twice.
 */
export const materializeSubscriberDigests = async (prisma: PrismaClient, now = new Date(),
  channelFilter?: Channel): Promise<number> => {
  const preferences = await prisma.newsletterSubscriberAlertPreference.findMany({
    where: { channel: channelFilter ?? { in: ['notification', 'email'] }, cadence: { in: ['daily', 'weekly'] },
      OR: [{ nextDigestAt: null }, { nextDigestAt: { lte: now } }] },
    orderBy: [{ nextDigestAt: 'asc' }, { id: 'asc' }], take: BATCH, select: preferenceSelect,
  })
  for (const preference of preferences) {
    const channel = channelOf(preference.channel)
    const cadence = cadenceOf(preference.cadence)
    if (!channel || !cadence || cadence === 'immediate') continue
    const next = preference.nextDigestAt ?? nextSubscriberAlertSlot(
      preference.startedAt, preference.timezone, channel, preference.id, cadence)
    if (next > now) {
      await prisma.newsletterSubscriberAlertPreference.updateMany({
        where: { id: preference.id, nextDigestAt: null, startedAt: preference.startedAt },
        data: { nextDigestAt: next },
      })
      continue
    }
    await prisma.$transaction(async (tx) => {
      const advanced = await tx.newsletterSubscriberAlertPreference.updateMany({
        where: { id: preference.id, digestThrough: preference.digestThrough,
          startedAt: preference.startedAt, nextDigestAt: preference.nextDigestAt },
        data: {
          digestThrough: next,
          nextDigestAt: nextDigestSlot(next, preference.timezone, channel, preference.id, cadence),
        },
      })
      if (advanced.count !== 1) return
      const where = {
        scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_EVENT,
        scopeId: preference.teamId,
        createdAt: { gt: preference.digestThrough, lte: next },
      }
      const [count, latest] = await Promise.all([
        tx.operationReceipt.count({ where }),
        tx.operationReceipt.findFirst({
          where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true },
        }),
      ])
      if (count > 0 && latest?.id) await tx.operationReceipt.createMany({
        data: [{
          scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
          scopeId: preference.id,
          operationKey: `window:${next.toISOString()}`,
          id: randomUUID(),
          organizationId: preference.organizationId,
          status: 'pending',
          expiresAt: next,
          payload: {
            eventId: null,
            cadence,
            channel,
            windowEnd: next.toISOString(),
            count,
            latestEventId: latest.id,
            claimedAt: null,
            deliveredAt: null,
          },
        }],
        skipDuplicates: true,
      })
    })
  }
  return preferences.length
}

type DeliveryPayload = {
  eventId: string | null
  cadence: string
  channel: string
  windowEnd: string | null
  count: number
  latestEventId: string
  claimedAt: string | null
  deliveredAt: string | null
}

type Delivery = {
  id: string
  preferenceId: string
  eventId: string | null
  cadence: string
  channel: string
  dueAt: Date
  windowEnd: Date | null
  count: number
  latestEventId: string
  state: string
  claimedAt: Date | null
  deliveredAt: Date | null
  createdAt: Date
  rawPayload: DeliveryPayload
  preference: Preference
}

const parseDeliveryPayload = (value: Prisma.JsonValue | null): DeliveryPayload => {
  const obj = (value && typeof value === 'object' && !Array.isArray(value))
    ? value as Record<string, unknown>
    : {}
  return {
    eventId: typeof obj.eventId === 'string' ? obj.eventId : null,
    cadence: typeof obj.cadence === 'string' ? obj.cadence : 'immediate',
    channel: typeof obj.channel === 'string' ? obj.channel : 'notification',
    windowEnd: typeof obj.windowEnd === 'string' ? obj.windowEnd : null,
    count: typeof obj.count === 'number' ? obj.count : 0,
    latestEventId: typeof obj.latestEventId === 'string' ? obj.latestEventId : '',
    claimedAt: typeof obj.claimedAt === 'string' ? obj.claimedAt : null,
    deliveredAt: typeof obj.deliveredAt === 'string' ? obj.deliveredAt : null,
  }
}

const toDelivery = (row: OperationReceipt, preference: Preference): Delivery => {
  const p = parseDeliveryPayload(row.payload)
  return {
    id: row.id ?? '',
    preferenceId: row.scopeId,
    eventId: p.eventId,
    cadence: p.cadence,
    channel: p.channel,
    dueAt: row.expiresAt ?? row.createdAt,
    windowEnd: p.windowEnd ? new Date(p.windowEnd) : null,
    count: p.count,
    latestEventId: p.latestEventId,
    state: row.status ?? 'pending',
    claimedAt: p.claimedAt ? new Date(p.claimedAt) : null,
    deliveredAt: p.deliveredAt ? new Date(p.deliveredAt) : null,
    createdAt: row.createdAt,
    rawPayload: p,
    preference,
  }
}

const latestSource = async (prisma: PrismaClient, delivery: Delivery) => {
  const event = await prisma.operationReceipt.findUnique({
    where: { id: delivery.latestEventId },
    select: { scopeKind: true, payload: true },
  })
  if (!event || event.scopeKind !== OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_EVENT) return null
  const p = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
    ? event.payload as { signupId?: unknown; contactSubmissionId?: unknown }
    : {}
  const signupId = typeof p.signupId === 'string' ? p.signupId : null
  const contactSubmissionId = typeof p.contactSubmissionId === 'string' ? p.contactSubmissionId : null
  const signup = signupId
    ? await prisma.newsletterSignup.findUnique({
      where: { id: signupId },
      select: { email: true, formId: true, form: { select: { senderConnectionId: true, title: true } } },
    })
    : null
  if (signup) {
    return {
      email: signup.email, formId: signup.formId, contactFormId: null,
      senderConnectionId: signup.form.senderConnectionId, title: signup.form.title,
    }
  }
  const contact = contactSubmissionId
    ? await prisma.contactFormSubmission.findUnique({
      where: { id: contactSubmissionId },
      select: { email: true, formId: true, form: { select: { notifyConnectionId: true, title: true } } },
    })
    : null
  return contact ? {
    email: contact.email, formId: null, contactFormId: contact.formId,
    senderConnectionId: contact.form.notifyConnectionId, title: contact.form.title,
  } : null
}

/** A form mailbox wins; a disconnected/deleted one falls back to another active mailbox in this team. */
const subscriberEmailSender = async (prisma: PrismaClient, preference: Preference,
  sourceMailboxId: string | null, secret: EncryptionKeyRingInput) => {
  let lastError: unknown
  if (sourceMailboxId) {
    try {
      const source = await resolveNewsletterSender(prisma, {
        organizationId: preference.organizationId, teamId: preference.teamId,
        senderConnectionId: sourceMailboxId,
      }, secret)
      if (source) return source
    } catch (error) { lastError = error }
  }
  const mailboxes = await prisma.mailboxConnection.findMany({
    where: { organizationId: preference.organizationId, teamId: preference.teamId,
      clientsOnly: false, status: 'active', credentialSecretCiphertext: { not: null },
      ...(sourceMailboxId ? { id: { not: sourceMailboxId } } : {}) },
    orderBy: { id: 'asc' }, select: { id: true },
  })
  for (const mailbox of mailboxes) {
    try {
      const sender = await resolveNewsletterSender(prisma, {
        organizationId: preference.organizationId, teamId: preference.teamId,
        senderConnectionId: mailbox.id,
      }, secret)
      if (sender) {
        if (lastError) console.warn('[worker.newsletter] subscriber alert sender fallback used', {
          teamId: preference.teamId, sourceMailboxId, fallbackMailboxId: mailbox.id,
          cause: lastError instanceof Error ? lastError.name : 'unknown',
        })
        return sender
      }
    } catch (error) { lastError = error }
  }
  if (lastError) throw lastError
  return null
}

/** Same fresh heartbeat/activity thresholds as the presence API; a sleeping device is not online. */
const recipientOnline = async (prisma: PrismaClient, preference: Preference, now: Date): Promise<boolean> => {
  const presence = await prisma.userPresence.findFirst({ where: {
    organizationId: preference.organizationId, userId: preference.userId,
    lastSeenAt: { gte: new Date(now.getTime() - 70_000) },
    OR: [{ manualState: 'active' }, { manualState: null,
      lastActiveAt: { gte: new Date(now.getTime() - 5 * 60_000) } }],
  }, select: { userId: true } })
  return presence !== null
}

const subscriberMessage = (delivery: Delivery, source: NonNullable<Awaited<ReturnType<typeof latestSource>>>,
  teamName: string): string => {
  const link = source.contactFormId
    ? `/comms/contact-forms/${source.contactFormId}?tab=messages`
    : source.formId ? `/comms/newsletter/forms/${source.formId}?tab=signups`
      : '/comms/newsletter?tab=forms'
  return delivery.count === 1
    ? `New subscriber for ${teamName}: ${source.email} joined through ${source.title}. [View signup](${link})`
    : `${delivery.count} new subscribers joined ${teamName}. [View signup forms](/comms/newsletter?tab=forms)`
}

const subscriberMessageTarget = async (tx: Prisma.TransactionClient, preference: Preference) => {
  if (!preference.agentId) {
    const assistant = await tx.agent.findFirst({ where: {
      agentKind: 'personal_assistant', deletedAt: null, organizationId: preference.organizationId,
      systemManaged: true,
    }, select: { id: true } })
    if (!assistant) return null
    const home = await ensurePersonalAssistantHomeInTransaction(tx, {
      agentId: assistant.id, organizationId: preference.organizationId,
      teamId: preference.teamId, userId: preference.userId,
    })
    return { agentId: assistant.id, ...home }
  }
  const agent = await tx.agent.findFirst({ where: {
    id: preference.agentId,
    AND: [buildVisibleAgentWhere({ organizationId: preference.organizationId,
      teamId: preference.teamId, userId: preference.userId, uoaMembershipVerified: true }),
    { agentKind: 'shared', executionMode: { not: 'external_mcp' },
      visibility: { in: ['private', 'team'] } }],
  }, select: { id: true } })
  if (!agent) return null
  const home = await resolveAgentConversation(tx, {
    agentId: agent.id, organizationId: preference.organizationId,
    onBehalfOfUserId: preference.userId, teamId: preference.teamId,
  })
  return home ? { agentId: agent.id, ...home } : null
}

/** A claim is the only point from which a worker may perform a side effect. */
const claim = async (prisma: PrismaClient, delivery: Delivery, now: Date): Promise<boolean> => {
  const changed = await prisma.operationReceipt.updateMany({
    where: {
      id: delivery.id,
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
      status: 'pending',
      expiresAt: { lte: now },
    },
    data: {
      status: 'sending',
      payload: { ...delivery.rawPayload, claimedAt: now.toISOString() },
    },
  })
  return changed.count === 1
}

const settle = async (prisma: PrismaClient, delivery: Delivery, state: 'pending' | 'sent' | 'skipped' | 'unknown',
  dueAt?: Date): Promise<unknown> =>
  prisma.operationReceipt.updateMany({
    where: {
      id: delivery.id,
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
      status: 'sending',
    },
    data: {
      status: state,
      ...(dueAt ? { expiresAt: dueAt } : {}),
      payload: {
        ...delivery.rawPayload,
        claimedAt: null,
        ...(state === 'sent' ? { deliveredAt: new Date().toISOString() } : {}),
      },
    },
  })

const retryAt = (delivery: Delivery, now = new Date()): Date => delivery.channel === 'notification'
  ? subscriberAlertWindowOpen(now, delivery.preference.timezone, 'notification')
    ? new Date(now.getTime() + 15_000)
    : nextSubscriberAlertSlot(now, delivery.preference.timezone, 'notification', delivery.id)
  : nextSubscriberAlertSlot(now, delivery.preference.timezone, 'email',
    delivery.id, delivery.cadence as Cadence)

export type SubscriberAlertDispatchDeps = {
  humanAuthorityAdmission?: HumanAuthorityAdmission
  personDisplays?: LivePersonDisplayResolver
  prisma: PrismaClient
  encryptionSecret: EncryptionKeyRingInput
  deliver?: MailboxMessageDeliver
  /** Test clock for the SMTP cutoff; production always reads wall time here. */
  clock?: () => Date
}

/** One bounded pass, called by the newsletter sweep on every worker. */
export const dispatchSubscriberAlerts = async (
  deps: SubscriberAlertDispatchDeps,
  now = new Date(),
  channelFilter?: Channel,
): Promise<number> => {
  const { prisma } = deps
  const rawPending = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
      status: 'pending',
      expiresAt: { lte: now },
      ...(channelFilter ? { payload: { path: ['channel'], equals: channelFilter } } : {}),
    },
    orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    take: BATCH,
  })
  const prefIds = [...new Set(rawPending.map((row) => row.scopeId))]
  const prefRows = prefIds.length === 0 ? [] : await prisma.newsletterSubscriberAlertPreference.findMany({
    where: { id: { in: prefIds } },
    select: preferenceSelect,
  })
  const prefMap = new Map(prefRows.map((p) => [p.id, p]))
  const pending: Delivery[] = rawPending.flatMap((row) => {
    const preference = prefMap.get(row.scopeId)
    return preference ? [toDelivery(row, preference)] : []
  })
  for (const delivery of pending) {
    const preference = delivery.preference
    const channel = channelOf(delivery.channel)
    if (!channel) continue
    if (!await claim(prisma, delivery, now)) continue
    if (preference.channel !== channel || preference.cadence !== delivery.cadence
      || preference.startedAt > delivery.createdAt) {
      await settle(prisma, delivery, 'skipped')
      continue
    }
    if (!subscriberAlertWindowOpen(channel === 'email' ? (deps.clock?.() ?? new Date()) : now,
      preference.timezone, channel)) {
      await settle(prisma, delivery, 'pending', retryAt(delivery, now))
      continue
    }
    let authority: Awaited<ReturnType<typeof prepareSubscriberAlertAuthority>>
    try { authority = await prepareSubscriberAlertAuthority(prisma, preference, deps.humanAuthorityAdmission) } catch {
      await settle(prisma, delivery, 'pending', retryAt(delivery, now))
      continue
    }
    if (authority.decision.status === 'denied') { await settle(prisma, delivery, 'skipped'); continue }
    if (authority.decision.status !== 'allowed') {
      await settle(prisma, delivery, 'pending', retryAt(delivery, now))
      continue
    }
    let source: Awaited<ReturnType<typeof latestSource>>
    try { source = await latestSource(prisma, delivery) } catch {
      await settle(prisma, delivery, 'pending', retryAt(delivery, now))
      continue
    }
    if (!source) { await settle(prisma, delivery, 'skipped'); continue }
    if (channel === 'notification') {
      let mode: ReturnType<typeof subscriberNotificationMode>
      try {
        mode = subscriberNotificationMode(now, preference.timezone,
          await recipientOnline(prisma, preference, now))
      } catch {
        await settle(prisma, delivery, 'pending', retryAt(delivery, now))
        continue
      }
      if (mode === 'hold') {
        await settle(prisma, delivery, 'pending', retryAt(delivery, now))
        continue
      }
      try {
        const result = await prisma.$transaction(async (tx) => {
          const receipt = await tx.operationReceipt.findFirst({
            where: {
              id: delivery.id,
              scopeKind: OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY,
              status: 'sending',
            },
            select: { id: true },
          })
          if (!receipt) return 'missing'
          if (!await consumeSubscriberAlertAuthority(tx, preference, authority)) return 'unavailable'
          const target = await subscriberMessageTarget(tx, preference)
          if (!target) return 'unavailable'
          const team = await tx.team.findUnique({ where: { id: preference.teamId }, select: { name: true } })
          await persistScheduledAgentMessage(tx, {
            messageId: delivery.id, agentId: target.agentId, channelId: target.channelId,
            threadId: target.threadId, organizationId: preference.organizationId,
            message: { content: subscriberMessage(delivery, source, team?.name ?? 'Your team'),
              basis: [{ scopeType: 'user', scopeId: preference.userId }], privateSources: [] },
            metadata: { newsletterSubscriber: { teamId: preference.teamId, count: delivery.count,
              cadence: delivery.cadence, deliveryId: delivery.id,
              formId: source.formId, contactFormId: source.contactFormId } },
            push: mode === 'silent' ? 'none' : 'normal',
          })
          await tx.operationReceipt.update({
            where: { id: delivery.id },
            data: {
              status: 'sent',
              payload: { ...delivery.rawPayload, claimedAt: null, deliveredAt: new Date().toISOString() },
            },
          })
          return 'sent'
        })
        if (result === 'unavailable') await settle(prisma, delivery, 'skipped')
      } catch {
        await settle(prisma, delivery, 'pending', retryAt(delivery, now))
      }
      continue
    }
    let to: string | null
    try { to = await subscriberRecipientAddress(prisma, preference, authority, deps.personDisplays) } catch {
      await settle(prisma, delivery, 'pending', retryAt(delivery))
      continue
    }
    if (!to) {
      await settle(prisma, delivery, 'pending', retryAt(delivery))
      continue
    }
    let sender: Awaited<ReturnType<typeof resolveNewsletterSender>>
    try {
      sender = await subscriberEmailSender(prisma, preference,
        source.senderConnectionId, deps.encryptionSecret)
    } catch {
      await settle(prisma, delivery, 'pending', retryAt(delivery))
      continue
    }
    if (!sender) {
      await settle(prisma, delivery, 'pending', retryAt(delivery))
      continue
    }
    // Recheck the hard 04:00 local cutoff immediately before SMTP.
    if (!subscriberAlertWindowOpen(deps.clock?.() ?? new Date(), preference.timezone, 'email')) {
      await settle(prisma, delivery, 'pending', retryAt(delivery))
      continue
    }
    const team = await prisma.team.findUnique({ where: { id: preference.teamId }, select: { name: true } })
    const teamName = team?.name ?? 'Your team'
    const subject = delivery.count === 1 ? `New subscriber to ${teamName}`
      : `${delivery.count} new subscribers in ${teamName}`
    const text = delivery.count === 1
      ? `${source.email} joined your subscriber list through ${source.title}.\n\nOpen Clients → Newsletter in Nessie to view the subscriber.`
      : `${delivery.count} people joined your subscriber lists.\n\nOpen Clients → Newsletter in Nessie to view them.`
    if (!await prisma.$transaction(tx => consumeSubscriberAlertAuthority(tx, preference, authority))) {
      await settle(prisma, delivery, 'pending', retryAt(delivery, now))
      continue
    }
    try {
      await (deps.deliver ?? deliverFromMailbox)(sender, {
        fromName: teamName,
        messageId: `subscriber-alert-${delivery.id}@${mailboxDomainOf(sender.connection.address)}`,
        subject, text, to: [to],
      })
    } catch (error) {
      const failure = await readMailboxFailure(prisma, sender, error)
      if (failure === 'refused') { await settle(prisma, delivery, 'skipped'); continue }
      if (failure === 'later' && (error instanceof MailDialError
        || (error instanceof SmtpError && error.code !== null))) {
        await settle(prisma, delivery, 'pending', nextSubscriberAlertSlot(
          new Date(), preference.timezone, 'email', delivery.id, delivery.cadence as Cadence))
        continue
      }
      // A failed SMTP handover can be ambiguous. Never send this message
      // twice; leave an explicit receipt for inspection instead.
      await settle(prisma, delivery, 'unknown')
      console.error('[worker.newsletter] subscriber alert email outcome unknown', { deliveryId: delivery.id, error })
      continue
    }
    await settle(prisma, delivery, 'sent')
  }
  return pending.length
}

/** A worker crash during SMTP may have sent; neither sweep nor retry resends. */
export const settleStaleSubscriberClaims = async (prisma: PrismaClient, now = new Date()): Promise<void> => {
  const stale = new Date(now.getTime() - 10 * 60_000)
  await prisma.$executeRaw(Prisma.sql`
    UPDATE operation_receipts
    SET status = 'pending',
        payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{claimedAt}', 'null'::jsonb, true),
        updated_at = now()
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY}
      AND status = 'sending'
      AND payload->>'channel' = 'notification'
      AND (payload->>'claimedAt')::timestamptz < ${stale}
  `)
  await prisma.$executeRaw(Prisma.sql`
    UPDATE operation_receipts
    SET status = 'unknown',
        payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{claimedAt}', 'null'::jsonb, true),
        updated_at = now()
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY}
      AND status = 'sending'
      AND payload->>'channel' = 'email'
      AND (payload->>'claimedAt')::timestamptz < ${stale}
  `)
}
