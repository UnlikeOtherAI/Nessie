import { Prisma, type PrismaClient } from '@prisma/client'
import { MailDialError, normalizeOutboundAddress, SmtpError } from '@nessie/agent-mail'
import { buildVisibleAgentWhere } from '@nessie/db'
import { resolveLiveEntitlementDecision, type EncryptionKeyRingInput } from '@nessie/runtime'
import { ensurePersonalAssistantHomeInTransaction, isLiveCommsTeamMember,
  listTeamMembers, resolveAgentConversation } from '@nessie/team-admin'

import { persistScheduledAgentMessage } from '../scheduled-message.js'

import { deliverFromMailbox, mailboxDomainOf, readMailboxFailure,
  type MailboxMessageDeliver } from './mailbox-send.js'
import { resolveNewsletterSender } from './sender.js'
import { nextSubscriberAlertSlot, subscriberAlertWindowOpen,
  subscriberNotificationMode } from './subscriber-alert-time.js'

type Channel = 'notification' | 'email'
type Cadence = 'immediate' | 'daily' | 'weekly'
const BATCH = 20
const preferenceSelect = {
  agentId: true, cadence: true, channel: true, digestThrough: true, id: true, nextDigestAt: true,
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
  const events = await prisma.newsletterSubscriberEvent.findMany({
    where: { materializedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: BATCH,
    select: { createdAt: true, id: true, organizationId: true, teamId: true },
  })
  for (const event of events) {
    await prisma.$transaction(async (tx) => {
      const preferences = await tx.newsletterSubscriberAlertPreference.findMany({
        where: { teamId: event.teamId, cadence: 'immediate', channel: { in: ['notification', 'email'] },
          startedAt: { lte: event.createdAt } },
        select: preferenceSelect,
      })
      await tx.newsletterSubscriberAlertDelivery.createMany({
        data: preferences.flatMap((preference) => {
          const channel = channelOf(preference.channel)
          if (!channel) return []
          return [{
            preferenceId: preference.id, eventId: event.id, latestEventId: event.id,
            cadence: 'immediate', channel, count: 1,
            dueAt: channel === 'notification'
              && subscriberAlertWindowOpen(event.createdAt, preference.timezone, 'notification')
              ? event.createdAt
              : nextSubscriberAlertSlot(event.createdAt, preference.timezone, channel,
                `${preference.id}:${event.id}`),
          }]
        }),
        skipDuplicates: true,
      })
      await tx.newsletterSubscriberEvent.updateMany({
        where: { id: event.id, materializedAt: null }, data: { materializedAt: new Date() },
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
      const where = { teamId: preference.teamId,
        createdAt: { gt: preference.digestThrough, lte: next } }
      const [count, latest] = await Promise.all([
        tx.newsletterSubscriberEvent.count({ where }),
        tx.newsletterSubscriberEvent.findFirst({
          where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true },
        }),
      ])
      if (count > 0 && latest) await tx.newsletterSubscriberAlertDelivery.createMany({
        data: [{
          preferenceId: preference.id, latestEventId: latest.id, cadence, channel, count,
          windowEnd: next, dueAt: next,
        }],
        skipDuplicates: true,
      })
    })
  }
  return preferences.length
}

type Delivery = Prisma.NewsletterSubscriberAlertDeliveryGetPayload<{
  include: {
    preference: { select: typeof preferenceSelect }
  }
}>

/** Fresh member standing, including UOA's authoritative team verdict. */
const memberStanding = async (prisma: PrismaClient, preference: Preference): Promise<'member' | 'gone' | 'unknown'> => {
  const verdict = await resolveLiveEntitlementDecision(prisma, {
    allowStoredIdentity: true, organizationId: preference.organizationId, userId: preference.userId,
  })
  if (verdict.status === 'unavailable') return 'unknown'
  if (verdict.status === 'denied') return 'gone'
  return await isLiveCommsTeamMember(prisma, {
    organizationId: preference.organizationId, teamId: preference.teamId, userId: preference.userId,
    uoaTeamRoles: verdict.entitlements.kind === 'uoa' ? { ...verdict.entitlements.teamRoles } : undefined,
  }) ? 'member' : 'gone'
}

const recipientAddress = async (prisma: PrismaClient, preference: Preference): Promise<string | null> => {
  const [user, team] = await Promise.all([
    prisma.user.findUnique({ where: { id: preference.userId }, select: { email: true, uoaSub: true } }),
    prisma.team.findUnique({ where: { id: preference.teamId },
      select: { externalOrgId: true, externalTeamId: true,
        project: { select: { organization: { select: { externalOrgId: true } } } } } }),
  ])
  if (!user || !team) return null
  if (!team.project.organization.externalOrgId) return normalizeOutboundAddress(user.email)
  if (!team.externalOrgId || !team.externalTeamId || !user.uoaSub) return null
  // Backend service read: the recipient explicitly opted in. UOA is the
  // source of their current email and team membership; no profile is stored.
  let cursor: string | undefined
  for (let page = 0; page < 50; page += 1) {
    const roster = await listTeamMembers({
      externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId,
    }, { limit: 100, status: 'ACTIVE', ...(cursor ? { cursor } : {}) })
    const member = roster.items.find((item) => item.uoaSub === user.uoaSub && item.status !== 'DEACTIVATED')
    if (member) return member.email ? normalizeOutboundAddress(member.email) : null
    if (!roster.meta.hasMore || !roster.meta.nextCursor) return null
    cursor = roster.meta.nextCursor
  }
  return null
}

const latestSource = async (prisma: PrismaClient, delivery: Delivery) => {
  const event = await prisma.newsletterSubscriberEvent.findUnique({
    where: { id: delivery.latestEventId },
    select: {
      signup: { select: { email: true, formId: true, form: {
        select: { senderConnectionId: true, title: true },
      } } },
      contactSubmission: { select: { email: true, formId: true, form: {
        select: { notifyConnectionId: true, title: true },
      } } },
    },
  })
  const signup = event?.signup
  const contact = event?.contactSubmission
  return signup ? {
    email: signup.email, formId: signup.formId, contactFormId: null,
    senderConnectionId: signup.form.senderConnectionId, title: signup.form.title,
  } : contact ? {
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
      status: 'active', credential: { isNot: null },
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
  const changed = await prisma.newsletterSubscriberAlertDelivery.updateMany({
    where: { id: delivery.id, state: 'pending', dueAt: { lte: now } },
    data: { state: 'sending', claimedAt: now },
  })
  return changed.count === 1
}

const settle = (prisma: PrismaClient, id: string, state: 'pending' | 'sent' | 'skipped' | 'unknown',
  dueAt?: Date): Promise<unknown> =>
  prisma.newsletterSubscriberAlertDelivery.updateMany({
    where: { id, state: 'sending' }, data: { state, claimedAt: null, ...(dueAt ? { dueAt } : {}),
      ...(state === 'sent' ? { deliveredAt: new Date() } : {}) },
  })

const retryAt = (delivery: Delivery, now = new Date()): Date => delivery.channel === 'notification'
  ? subscriberAlertWindowOpen(now, delivery.preference.timezone, 'notification')
    ? new Date(now.getTime() + 15_000)
    : nextSubscriberAlertSlot(now, delivery.preference.timezone, 'notification', delivery.id)
  : nextSubscriberAlertSlot(now, delivery.preference.timezone, 'email',
    delivery.id, delivery.cadence as Cadence)

export type SubscriberAlertDispatchDeps = {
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
  const pending = await prisma.newsletterSubscriberAlertDelivery.findMany({
    where: { state: 'pending', dueAt: { lte: now }, ...(channelFilter ? { channel: channelFilter } : {}) },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }], take: BATCH,
    include: { preference: { select: preferenceSelect } },
  })
  for (const delivery of pending) {
    const preference = delivery.preference
    const channel = channelOf(delivery.channel)
    if (!channel) continue
    if (!await claim(prisma, delivery, now)) continue
    if (preference.channel !== channel || preference.cadence !== delivery.cadence
      || preference.startedAt > delivery.createdAt) {
      await settle(prisma, delivery.id, 'skipped')
      continue
    }
    if (!subscriberAlertWindowOpen(channel === 'email' ? (deps.clock?.() ?? new Date()) : now,
      preference.timezone, channel)) {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
      continue
    }
    let standing: Awaited<ReturnType<typeof memberStanding>>
    try { standing = await memberStanding(prisma, preference) } catch {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
      continue
    }
    if (standing === 'gone') { await settle(prisma, delivery.id, 'skipped'); continue }
    if (standing === 'unknown') {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
      continue
    }
    let source: Awaited<ReturnType<typeof latestSource>>
    try { source = await latestSource(prisma, delivery) } catch {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
      continue
    }
    if (!source) { await settle(prisma, delivery.id, 'skipped'); continue }
    if (channel === 'notification') {
      let mode: ReturnType<typeof subscriberNotificationMode>
      try {
        mode = subscriberNotificationMode(now, preference.timezone,
          await recipientOnline(prisma, preference, now))
      } catch {
        await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
        continue
      }
      if (mode === 'hold') {
        await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
        continue
      }
      try {
        const result = await prisma.$transaction(async (tx) => {
          const receipt = await tx.newsletterSubscriberAlertDelivery.findFirst({
            where: { id: delivery.id, state: 'sending' }, select: { id: true },
          })
          if (!receipt) return 'missing'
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
          await tx.newsletterSubscriberAlertDelivery.update({ where: { id: delivery.id },
            data: { state: 'sent', claimedAt: null, deliveredAt: new Date() } })
          return 'sent'
        })
        if (result === 'unavailable') await settle(prisma, delivery.id, 'skipped')
      } catch {
        await settle(prisma, delivery.id, 'pending', retryAt(delivery, now))
      }
      continue
    }
    let to: string | null
    try { to = await recipientAddress(prisma, preference) } catch {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery))
      continue
    }
    if (!to) {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery))
      continue
    }
    let sender: Awaited<ReturnType<typeof resolveNewsletterSender>>
    try {
      sender = await subscriberEmailSender(prisma, preference,
        source.senderConnectionId, deps.encryptionSecret)
    } catch {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery))
      continue
    }
    if (!sender) {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery))
      continue
    }
    // Recheck the hard 04:00 local cutoff immediately before SMTP.
    if (!subscriberAlertWindowOpen(deps.clock?.() ?? new Date(), preference.timezone, 'email')) {
      await settle(prisma, delivery.id, 'pending', retryAt(delivery))
      continue
    }
    const team = await prisma.team.findUnique({ where: { id: preference.teamId }, select: { name: true } })
    const teamName = team?.name ?? 'Your team'
    const subject = delivery.count === 1 ? `New subscriber to ${teamName}`
      : `${delivery.count} new subscribers in ${teamName}`
    const text = delivery.count === 1
      ? `${source.email} joined your subscriber list through ${source.title}.\n\nOpen Clients → Newsletter in Nessie to view the subscriber.`
      : `${delivery.count} people joined your subscriber lists.\n\nOpen Clients → Newsletter in Nessie to view them.`
    try {
      await (deps.deliver ?? deliverFromMailbox)(sender, {
        fromName: teamName,
        messageId: `subscriber-alert-${delivery.id}@${mailboxDomainOf(sender.connection.address)}`,
        subject, text, to: [to],
      })
    } catch (error) {
      const failure = await readMailboxFailure(prisma, sender, error)
      if (failure === 'refused') { await settle(prisma, delivery.id, 'skipped'); continue }
      if (failure === 'later' && (error instanceof MailDialError
        || (error instanceof SmtpError && error.code !== null))) {
        await settle(prisma, delivery.id, 'pending', nextSubscriberAlertSlot(
          new Date(), preference.timezone, 'email', delivery.id, delivery.cadence as Cadence))
        continue
      }
      // A failed SMTP handover can be ambiguous. Never send this message
      // twice; leave an explicit receipt for inspection instead.
      await settle(prisma, delivery.id, 'unknown')
      console.error('[worker.newsletter] subscriber alert email outcome unknown', { deliveryId: delivery.id, error })
      continue
    }
    await settle(prisma, delivery.id, 'sent')
  }
  return pending.length
}

/** A worker crash during SMTP may have sent; neither sweep nor retry resends. */
export const settleStaleSubscriberClaims = async (prisma: PrismaClient, now = new Date()): Promise<void> => {
  const stale = new Date(now.getTime() - 10 * 60_000)
  await prisma.newsletterSubscriberAlertDelivery.updateMany({
    where: { channel: 'notification', state: 'sending', claimedAt: { lt: stale } },
    data: { state: 'pending', claimedAt: null },
  })
  await prisma.newsletterSubscriberAlertDelivery.updateMany({
    where: { channel: 'email', state: 'sending', claimedAt: { lt: stale } },
    data: { state: 'unknown', claimedAt: null },
  })
}
