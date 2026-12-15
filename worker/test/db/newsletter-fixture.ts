import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { SmtpError, type MailboxDelivery, type OutboundEmail, type SmtpStage } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret, type EncryptionKeyRing } from '@nessie/runtime'
import {
  NEWSLETTER_DEFAULT_STYLE,
  captureActorAuthorityReference,
  AuthorizedActionContextSchema,
  NEWSLETTER_SEND_TOPIC,
  type NewsletterEmailDocument,
  type NewsletterSendContext,
} from '@nessie/schemas'

import { sendNewsletterBatch, type NewsletterSendDeps } from '../../src/control/newsletter/send-batch.js'
import { assertGlobalQueuesQuiet } from './support.js'

/*
 * A team with one mailbox, one contact list and campaigns admitted for
 * sending, for the newsletter worker's suites. The rows a send consumes are
 * seeded here as the API's admission writes them; the mail server is a
 * function that answers each recipient from the test's own table.
 */

export const NEWSLETTER_ENCRYPTION: EncryptionKeyRing = {
  activeVersion: 'ci-test',
  keys: { 'ci-test': 'newsletter-worker-test-root' },
}
export const NEWSLETTER_SECRET = 'newsletter-worker-test-secret'
export const NEWSLETTER_ORIGINS = { admin: 'https://app.nessie.test', api: 'https://api.nessie.test' }

export const NEWSLETTER_CONTENT: NewsletterEmailDocument = {
  content: [
    { props: { align: 'left', id: 'h', level: 'h1', text: 'October news' }, type: 'Heading' },
    { props: { html: '<p>See <a href="https://acme.test/menu">the menu</a>.</p>', id: 't' }, type: 'Text' },
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
}

export const NEWSLETTER_SEND_CONTEXT: NewsletterSendContext = {
  language: 'en-GB',
  links: [{ label: 'the menu', url: 'https://acme.test/menu' }],
  logoUrl: null,
  pictures: {},
  postalAddress: '1 Roast Street',
  teamName: 'Acme Coffee',
}

const NOTHING_SKIPPED = { bounced: 0, duplicate: 0, noEmail: 0, unreadable: 0, unsubscribed: 0 }

/** One copy's server answer. `dropped` means the connection failed before the body left. */
export type MailAnswer = MailboxDelivery | { outcome: 'dropped' }

export const ACCEPTED: MailAnswer = { outcome: 'accepted' }

/** A server's "no" at one step, written as the server writes it: `550 5.1.1 No such user`. */
export const refused = (stage: SmtpStage, reply: string, sessionOpen = true): MailAnswer => {
  const code = Number(reply.slice(0, 3))
  const kind = stage === 'rcpt' ? 'recipient' : code >= 500 ? 'protocol' : 'transient'
  return {
    error: new SmtpError(`The mail server said no (${reply})`, code, kind, stage === 'body', {
      enhanced: /^\d{3} ([245]\.\d+\.\d+)/.exec(reply)?.[1] ?? null, reply, stage,
    }),
    outcome: 'refused',
    sessionOpen,
  }
}

/**
 * The team's mailbox as the sender reaches it. `handedOver` is every message
 * whose body left for the server — accepted, or never answered — which is
 * what "sent at most once" is counted from.
 */
export const fakeMailbox = (
  answer: (email: string, turn: number) => MailAnswer | Promise<MailAnswer> = () => ACCEPTED,
  open: () => Promise<void> = async () => undefined,
) => {
  const handedOver: Array<Omit<OutboundEmail, 'fromAddress'>> = []
  const asked: string[] = []
  const state = { sessions: 0 }
  const openSession: NonNullable<NewsletterSendDeps['openSession']> = async () => {
    state.sessions += 1
    await open()
    return {
      close: () => undefined,
      deliver: async (email) => {
        const to = email.to[0] ?? ''
        asked.push(to)
        const outcome = await answer(to, asked.filter((address) => address === to).length)
        if (outcome.outcome === 'dropped') throw new Error('The connection was reset.')
        if (outcome.outcome === 'accepted' || outcome.outcome === 'unknown') handedOver.push(email)
        return outcome
      },
    }
  }
  return {
    /** Every address the server was asked about, in order, refused ones included. */
    asked,
    handedOver,
    handedOverTo: () => handedOver.map((email) => email.to[0] ?? ''),
    openSession,
    state,
  }
}

export type NewsletterFixture = {
  prisma: PrismaClient
  organizationId: string
  teamId: string
  memberId: string
  mailboxId: string
  /** The mailbox's own address: the From, and the Message-ID's domain. */
  address: string
  listId: string
  /** A campaign admitted for sending, with one `pending` recipient per address. */
  campaign: (emails: string[], overrides?: Partial<Prisma.NewsletterCampaignUncheckedCreateInput>) => Promise<string>
  /** One `newsletter.send` job for the campaign, as the queue would run it. */
  send: (campaignId: string, mailbox: ReturnType<typeof fakeMailbox>, signal?: AbortSignal) => Promise<void>
  /** The campaign's recipients by address, in the order they were given. */
  recipients: (campaignId: string) => Promise<Map<string, Prisma.NewsletterRecipientGetPayload<object>>>
  /** The campaign's queued jobs, soonest first, with how far ahead each is due. */
  queued: (campaignId: string) => Promise<Array<{ dueInMs: number; status: string }>>
  /** Time passes: the pause the campaign is in has ended. */
  endPause: (campaignId: string) => Promise<void>
  deps: (mailbox: ReturnType<typeof fakeMailbox>) => NewsletterSendDeps
}

/**
 * The newsletter sweeps look at every campaign in the database, as the
 * worker's own timers do. Like the mailbox pollers, they are driven only on a
 * database where this suite's rows are the only ones they would act on.
 */
export const assertNoForeignNewsletterWork = async (prisma: PrismaClient, organizationId: string): Promise<void> => {
  const foreign = await prisma.newsletterCampaign.count({
    where: { organizationId: { not: organizationId }, status: { in: ['scheduled', 'sending'] } },
  })
  if (foreign === 0) return
  throw new Error(
    `This suite drives the newsletter sweeps, which start and revive campaigns across the WHOLE database, and `
    + `DATABASE_URL already holds ${foreign} scheduled or sending campaign(s) of another organisation. `
    + 'Point DATABASE_URL at a dedicated, freshly migrated test database.',
  )
}

export const withNewsletter = async (run: (fixture: NewsletterFixture) => Promise<void>): Promise<void> => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const ids = { member: randomUUID(), organization: randomUUID() }
  const campaignIds: string[] = []
  let successful = false
  try {
    await assertGlobalQueuesQuiet(prisma)
    const member = await prisma.user.create({
      data: { id: ids.member, email: `newsletter-worker-${suffix}@example.test`, displayName: 'Dana Sender' },
    })
    const organization = await prisma.organization.create({
      data: { id: ids.organization, name: `Newsletter worker ${suffix}` },
    })
    await prisma.organizationMember.create({
      data: { organizationId: organization.id, role: 'admin', userId: member.id },
    })
    const project = await prisma.project.create({ data: { name: 'Clients', organizationId: organization.id } })
    const team = await prisma.team.create({ data: { name: 'Clients', projectId: project.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: member.id } })
    const address = `news-${suffix}@acme.test`
    const mailbox = await prisma.mailboxConnection.create({ data: {
      address, imapHost: 'mail.acme.test', imapPort: 993, label: 'News', organizationId: organization.id,
      smtpHost: 'mail.acme.test', smtpPort: 465, smtpSecurity: 'tls', status: 'active', teamId: team.id,
      username: address,
      credential: { create: {
        keyVersion: 'ci-test',
        secretCiphertext: sealSecret(NEWSLETTER_ENCRYPTION, 'synthetic-fixture-password',
          AT_REST_SECRET_PURPOSE.mailboxCredential),
      } },
    } })
    const list = await prisma.commsContactList.create({
      data: { name: 'Regulars', organizationId: organization.id, teamId: team.id },
    })
    const fixture: NewsletterFixture = {
      address,
      listId: list.id,
      mailboxId: mailbox.id,
      memberId: member.id,
      organizationId: organization.id,
      prisma,
      teamId: team.id,
      campaign: async (emails, overrides = {}) => {
        const campaign = await prisma.newsletterCampaign.create({ data: {
          audienceProgress: { skipped: NOTHING_SKIPPED }, audienceState: 'ready', content: NEWSLETTER_CONTENT,
          createdByUserId: member.id, fromName: 'Acme Coffee', listId: list.id, name: 'October news',
          organizationId: organization.id, previewText: 'This month', recipientCount: emails.length,
          sendContext: NEWSLETTER_SEND_CONTEXT, senderConnectionId: mailbox.id, sentAt: new Date(),
          sentByUserId: member.id, status: 'sending', subject: 'October news', teamId: team.id, ...overrides,
        } })
        const original = captureActorAuthorityReference(AuthorizedActionContextSchema.parse({
          actor: { actorType: 'user', actorId: member.id }, tenant: { organizationId: organization.id, teamId: team.id },
          actionContext: { requestId: 'newsletter-worker-fixture' },
        }))
        const epoch = await prisma.newsletterSendAuthorityEpoch.create({ data: { campaignId: campaign.id,
          organizationId: organization.id, teamId: team.id, userId: member.id, actorContext: original,
          kind: 'historical', contentRevision: campaign.contentRevision, senderConnectionId: campaign.senderConnectionId } })
        await prisma.newsletterCampaign.update({ where: { id: campaign.id },
          data: { currentSendAuthorityId: epoch.id } })
        campaignIds.push(campaign.id)
        // Ids that sort as the addresses were given, so a test can say who is first in line.
        const idPrefix = randomUUID().slice(0, 24)
        await prisma.newsletterRecipient.createMany({ data: emails.map((email, index) => ({
          authorityId: organization.id, campaignId: campaign.id, email, name: email.split('@')[0] ?? '',
          id: `${idPrefix}${index.toString(16).padStart(12, '0')}`,
          organizationId: organization.id, providerRecordId: `record-${email}`, teamId: team.id,
        })) })
        return campaign.id
      },
      deps: (mailbox) => ({
        encryptionSecret: NEWSLETTER_ENCRYPTION,
        openSession: mailbox.openSession,
        origins: () => NEWSLETTER_ORIGINS,
        prisma,
        secret: NEWSLETTER_SECRET,
      }),
      endPause: async (campaignId) => {
        await prisma.$executeRaw(Prisma.sql`
          UPDATE newsletter_campaigns SET paused_until = now() - interval '1 second' WHERE id = ${campaignId}::uuid
        `)
      },
      queued: (campaignId) => prisma.$queryRaw(Prisma.sql`
        SELECT status, (extract(epoch FROM enqueued_at - now()) * 1000)::float8 AS "dueInMs"
        FROM queue_jobs
        WHERE topic = ${NEWSLETTER_SEND_TOPIC} AND payload->>'campaignId' = ${campaignId}
        ORDER BY enqueued_at
      `),
      recipients: async (campaignId) => new Map(
        (await prisma.newsletterRecipient.findMany({ orderBy: { id: 'asc' }, where: { campaignId } }))
          .map((row) => [row.email, row]),
      ),
      send: (campaignId, mailbox, signal = new AbortController().signal) =>
        sendNewsletterBatch(fixture.deps(mailbox), { campaignId }, { signal }),
    }
    await run(fixture)
    successful = true
  } finally {
    try {
      if (!successful) console.error('Retained newsletter fixture:', { ...ids, campaignIds })
      else await prisma.$transaction(async (tx) => {
        for (const id of campaignIds) await tx.$executeRaw(Prisma.sql`
          DELETE FROM queue_jobs WHERE topic = ${NEWSLETTER_SEND_TOPIC} AND payload->>'campaignId' = ${id}`)
        await tx.commsConversation.deleteMany({ where: { organizationId: ids.organization } })
        await tx.commsEndpoint.deleteMany({ where: { organizationId: ids.organization } })
        await tx.organization.delete({ where: { id: ids.organization } })
        await tx.user.delete({ where: { id: ids.member } })
      })
    } catch (error) {
      console.error('Retained newsletter fixture after cleanup failure:', { ...ids, campaignIds })
      throw error
    } finally {
      await prisma.$disconnect()
    }
  }
}

export const people = (count: number, prefix = 'p'): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}${String(index + 1).padStart(3, '0')}@example.com`)

export const campaignOf = (fixture: NewsletterFixture, id: string) =>
  fixture.prisma.newsletterCampaign.findUniqueOrThrow({ where: { id } })

export const states = async (fixture: NewsletterFixture, id: string): Promise<Record<string, string>> =>
  Object.fromEntries([...await fixture.recipients(id)].map(([email, row]) => [email, row.state]))

/** How far ahead of the database's clock the campaign's pause ends. */
export const pausedForMs = async (fixture: NewsletterFixture, id: string): Promise<number> => {
  const [row] = await fixture.prisma.$queryRaw<Array<{ ms: number | null }>>(Prisma.sql`
    SELECT (extract(epoch FROM paused_until - now()) * 1000)::float8 AS ms
    FROM newsletter_campaigns WHERE id = ${id}::uuid
  `)
  return row?.ms ?? 0
}

/** The claims a worker left behind long enough ago to be past the horizon. */
export const ageClaims = async (fixture: NewsletterFixture, id: string): Promise<void> => {
  await fixture.prisma.$executeRaw(Prisma.sql`
    UPDATE newsletter_recipients SET claimed_at = claimed_at - interval '5 minutes'
    WHERE campaign_id = ${id}::uuid AND state = 'sending'
  `)
}

export const unique = (values: string[]): boolean => new Set(values).size === values.length
