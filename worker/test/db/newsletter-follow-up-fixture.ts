import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  InternalEventDeliveryPayloadSchema,
  NEWSLETTER_ACTIVITY_EVENT,
  NewsletterActivityPayloadSchema,
  emptyNewsletterDocument,
  internalEventKickoffOf,
  type NewsletterActivityPayload,
} from '@nessie/schemas'
import { ensureNewsletterFollowUpTrigger } from '@nessie/team-admin'

// A team with a sent campaign and what its recipients did, as the server and
// worker tracks leave it (docs/standards/newsletter.md): the rows the
// follow-up job reads, written by hand. Not a test file itself: `test:db`
// globs `*.test.ts`.

export const LINKS = [
  { label: 'See the menu', url: 'https://acme.example/menu' },
  { label: 'Book a table', url: 'https://acme.example/book' },
  { label: 'Our story', url: 'https://acme.example/story' },
]

/** The moment the campaign went out; activity is written in minutes after it. */
export const SENT_AT = new Date('2026-10-01T09:00:00.000Z')
export const minutesAfterSend = (minutes: number): Date => new Date(SENT_AT.getTime() + minutes * 60_000)

type Activity = {
  /** Minutes after the send. */
  openedAt?: number
  /** Minutes after the send, and the places in the link table that were pressed. */
  clicked?: { at: number; links: number[] }
  unsubscribed?: { at: number; scope: 'list' | 'all'; reason: string | null }
}

export const seedNewsletter = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { displayName: 'Katka', email: `nl-follow-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `nl-follow-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
  await prisma.organizationPrincipal.create({ data: {
    organizationId: organization.id, userId: owner.id,
  } })
  const team = async (name: string) => {
    const project = await prisma.project.create({ data: { name: `${name} ${suffix}`, organizationId: organization.id } })
    return (await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: project.id } })).id
  }
  const teamId = await team('Acme Coffee')
  const agent = async (name: string, inTeam = teamId) => (await prisma.agent.create({
    data: { name: `${name} ${suffix.slice(0, 6)}`, organizationId: organization.id, teamId: inTeam },
  })).id
  const authority = await prisma.commsCrmAuthority.create({
    data: { organizationId: organization.id, teamId, provider: 'deepcrm', connectionRef: `deepcrm-${suffix}` },
  })
  const list = async (name: string) => (await prisma.commsContactList.create({
    data: { organizationId: organization.id, teamId, name },
  })).id

  const campaign = async (input: { name?: string; listId?: string | null; agentId?: string | null } = {}) =>
    (await prisma.newsletterCampaign.create({
      data: {
        organizationId: organization.id,
        teamId,
        name: input.name ?? 'October news',
        subject: 'New beans, and a table for two',
        listId: input.listId ?? null,
        agentId: input.agentId ?? null,
        status: 'sent',
        content: emptyNewsletterDocument() as unknown as Prisma.InputJsonValue,
        sendContext: {
          language: 'en-GB', links: LINKS, logoUrl: null, pictures: {}, postalAddress: '1 Roast Lane', teamName: 'Acme Coffee',
        },
        sentAt: SENT_AT,
        completedAt: SENT_AT,
        sentByUserId: owner.id,
      },
    })).id

  /** One recipient and what they did, with the event rows the counting writes. */
  const recipient = async (campaignId: string, name: string, activity: Activity = {}) => {
    const openedAt = activity.openedAt === undefined ? null : minutesAfterSend(activity.openedAt)
    const clickedAt = activity.clicked ? minutesAfterSend(activity.clicked.at) : null
    const left = activity.unsubscribed
    const row = await prisma.newsletterRecipient.create({
      data: {
        campaignId,
        organizationId: organization.id,
        teamId,
        authorityId: authority.id,
        providerRecordId: `rec-${randomUUID()}`,
        email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}.${randomUUID().slice(0, 8)}@example.test`,
        name,
        state: 'sent',
        sentAt: SENT_AT,
        openCount: openedAt ? 1 : 0,
        firstOpenedAt: openedAt,
        lastOpenedAt: openedAt,
        clickCount: activity.clicked?.links.length ?? 0,
        firstClickedAt: clickedAt,
        lastClickedAt: clickedAt,
        unsubscribedAt: left ? minutesAfterSend(left.at) : null,
        unsubscribeScope: left?.scope ?? null,
        unsubscribeReason: left?.reason ?? null,
      },
    })
    if (activity.clicked && clickedAt) {
      await prisma.newsletterEvent.createMany({
        data: activity.clicked.links.map((linkIndex) => ({
          campaignId, recipientId: row.id, kind: 'click', linkIndex, occurredAt: clickedAt,
        })),
      })
    }
    return row
  }

  /** The agent is chosen as the Newsletter pages choose it: the whole setup. */
  const choose = (agentId: string, userId = owner.id) => prisma.$transaction((tx) =>
    ensureNewsletterFollowUpTrigger(tx, { organizationId: organization.id, teamId, agentId, userId }))

  return {
    organizationId: organization.id,
    ownerId: owner.id,
    teamId,
    authorityId: authority.id,
    team,
    agent,
    list,
    campaign,
    recipient,
    choose,
    cleanup: async () => {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs
        WHERE payload->>'organizationId' = ${organization.id}
           OR payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}
           OR payload->>'campaignId' IN (
             SELECT "id"::text FROM "newsletter_campaigns" WHERE "organization_id" = ${organization.id}::uuid
           )`)
      await prisma.organization.deleteMany({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: owner.id } })
    },
  }
}
export type NewsletterSeed = Awaited<ReturnType<typeof seedNewsletter>>

/** A job as the queue hands it out: its own id each time, unless a test hands the same one out twice. */
export const job = (campaignId: string, jobId: string = randomUUID()) => ({ campaignId, jobId })

export const cursorOf = async (prisma: PrismaClient, campaignId: string): Promise<Date | null> =>
  (await prisma.newsletterCampaign.findUniqueOrThrow({
    where: { id: campaignId }, select: { followUpCursorAt: true },
  })).followUpCursorAt

/** The agent's follow-up trigger and its deliveries, oldest first, each with its envelope. */
export const followUpDeliveries = async (prisma: PrismaClient, agentId: string) => {
  const trigger = await prisma.agentTrigger.findFirstOrThrow({
    where: { agentId, eventName: NEWSLETTER_ACTIVITY_EVENT },
  })
  const deliveries = await prisma.agentTriggerDelivery.findMany({
    where: { triggerId: trigger.id }, orderBy: { createdAt: 'asc' },
  })
  return {
    trigger,
    deliveries: deliveries.map((row) => ({ ...row, envelope: InternalEventDeliveryPayloadSchema.parse(row.payload) })),
  }
}

/** Every payload the kickoffs of a thread hold, in the order they were told. */
export const payloadsTold = async (prisma: PrismaClient, threadId: string): Promise<NewsletterActivityPayload[]> => {
  const kickoffs = await prisma.message.findMany({
    where: { threadId, role: 'system' }, orderBy: { createdAt: 'asc' }, select: { metadata: true },
  })
  return kickoffs.flatMap((message) => internalEventKickoffOf(message.metadata)?.events ?? [])
    .map((event) => NewsletterActivityPayloadSchema.parse(event.payload))
}
