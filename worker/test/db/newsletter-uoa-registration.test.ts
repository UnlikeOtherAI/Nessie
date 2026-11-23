import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { AT_REST_SECRET_PURPOSE, createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  sealSecret, toEncryptionKeyRing, type PinnedFetch, type QueueHandler } from '@nessie/runtime'
import { AuthorizedActionContextSchema, captureActorAuthorityReference, NEWSLETTER_SEND_TOPIC } from '@nessie/schemas'
import { newsletterSenderBinding } from '@nessie/team-admin'

import { registerWorkerClientsSubscriptions } from '../../src/worker-subscriptions-clients.js'
import { NEWSLETTER_CONTENT, NEWSLETTER_ENCRYPTION, NEWSLETTER_SECRET, NEWSLETTER_SEND_CONTEXT }
  from './newsletter-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A `newsletter.send` job for an organisation that signs in through UOA, run
 * by the handler the worker's Clients registration subscribes — not by
 * `sendNewsletterBatch` with hand-built deps. On 2026-11-23 `startWorker`
 * called that registration without its human-authority admission, so every
 * bound campaign re-admitted its sender with nothing and paused as `required`
 * within seconds; the other newsletter suites seed an unbound organisation,
 * where the local standing check needs no admission, and never saw it.
 *
 * The mailbox points at a loopback address the mail dialer refuses before any
 * packet leaves, so the batch's only way to get that far is to pass the
 * sender's authority first.
 */

type Deps = Parameters<typeof registerWorkerClientsSubscriptions>[0]

const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

runDatabaseTest('a UOA-bound campaign sent through the Clients registration passes its sender authority', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofId = randomUUID()
  const campaignIds: string[] = []
  t.after(async () => {
    for (const id of campaignIds) await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE topic = ${NEWSLETTER_SEND_TOPIC} AND payload->>'campaignId' = ${id}`)
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: proofId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Clients' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofId }
  await prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: proofId,
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(NEWSLETTER_ENCRYPTION), 'uoa.assurance', proofId) } })

  // UOA's answers for the owner who pressed Send: an active proof, and admin of the organisation.
  const asked: string[] = []
  const uoaAssuranceResolver = createUoaAssuranceResolver(prisma, NEWSLETTER_ENCRYPTION)
  const admission = createUoaHumanAdmission(prisma, { settings, assuranceResolver: uoaAssuranceResolver,
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input))
      asked.push(url.pathname)
      const body = JSON.parse(String(init?.body ?? '{}')) as { assurance_ref?: string }
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: body.assurance_ref ?? proofId, method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    }) as PinnedFetch })

  const address = `news-${randomUUID()}@acme.test`
  const mailbox = await prisma.mailboxConnection.create({ data: {
    address, imapHost: '127.0.0.1', imapPort: 993, label: 'News', organizationId: organization.id,
    smtpHost: '127.0.0.1', smtpPort: 465, smtpSecurity: 'tls', status: 'active', teamId: team.id, username: address,
    credential: { create: { keyVersion: 'ci-test', secretCiphertext: sealSecret(NEWSLETTER_ENCRYPTION,
      'synthetic-fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential) } },
  } })
  const list = await prisma.commsContactList.create({
    data: { name: 'Regulars', organizationId: organization.id, teamId: team.id },
  })
  const origin = captureActorAuthorityReference(AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id }, tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'newsletter-uoa-registration', uoaIdentity: identity } }))
  const campaign = await prisma.newsletterCampaign.create({ data: {
    audienceProgress: { skipped: { bounced: 0, duplicate: 0, noEmail: 0, unreadable: 0, unsubscribed: 0 } },
    audienceState: 'ready', content: NEWSLETTER_CONTENT, createdByUserId: user.id, fromName: 'Acme Coffee',
    listId: list.id, name: 'October news', organizationId: organization.id, previewText: 'This month',
    recipientCount: 2, sendActorContext: origin, sendContext: NEWSLETTER_SEND_CONTEXT,
    senderConnectionId: mailbox.id, sentAt: new Date(), sentByUserId: user.id, status: 'sending',
    subject: 'October news', teamId: team.id,
  } })
  campaignIds.push(campaign.id)
  const epoch = await prisma.newsletterSendAuthorityEpoch.create({ data: { campaignId: campaign.id,
    organizationId: organization.id, teamId: team.id, userId: user.id, actorContext: origin, kind: 'initial',
    contentRevision: campaign.contentRevision, senderConnectionId: mailbox.id,
    senderBinding: newsletterSenderBinding(mailbox) } })
  await prisma.newsletterCampaign.update({ where: { id: campaign.id }, data: { currentSendAuthorityId: epoch.id } })
  await prisma.newsletterRecipient.createMany({ data: ['ana@example.com', 'ben@example.com'].map((email) => ({
    authorityId: organization.id, campaignId: campaign.id, email, name: email.split('@')[0] ?? '',
    organizationId: organization.id, providerRecordId: `record-${email}`, teamId: team.id,
  })) })

  // The worker's Clients registration, given what `startWorker` gives it; only the queue is this test's.
  const handlers = new Map<string, QueueHandler>()
  registerWorkerClientsSubscriptions({
    abortSignal: new AbortController().signal,
    config: loadConfig({ argv: [], env: { NESSIE_AUTH_SECRET: NEWSLETTER_SECRET, NESSIE_MODE: 'local' } }),
    deepCrm: { identity: null, mcpUrl: 'https://deepcrm.invalid/mcp' },
    encryptionKeyRing: NEWSLETTER_ENCRYPTION,
    fileService: {} as Deps['fileService'],
    humanAuthorityAdmission: admission,
    modelClient: {} as Deps['modelClient'],
    prisma,
    realtimeTransport: {} as Deps['realtimeTransport'],
    uoaAssuranceResolver,
    subscribe: (topic, handler) => {
      handlers.set(topic, handler)
      return { done: Promise.resolve(), stop: () => undefined, abandon: async () => undefined }
    },
  })
  const send = handlers.get(NEWSLETTER_SEND_TOPIC)
  assert.ok(send, 'the Clients registration subscribes the newsletter send topic')
  await send({ attempt: 1, enqueuedAt: new Date().toISOString(), id: randomUUID(), maxAttempts: 5,
    payload: { authorityEpochId: epoch.id, campaignId: campaign.id }, topic: NEWSLETTER_SEND_TOPIC },
  { signal: new AbortController().signal })

  const after = await prisma.newsletterCampaign.findUniqueOrThrow({ where: { id: campaign.id } })
  assert.equal(after.authorizationPause, null,
    'the sender is re-admitted through UOA; without the admission the campaign pauses as `required`')
  assert.ok(asked.includes('/org/assurance/validate'), 'the registered handler asked UOA about the sender')
  // Past the authority, the batch claimed its rows and dialled the mailbox, which the test made unreachable.
  assert.equal(after.status, 'sending')
  assert.equal(after.pauseReason, 'senderUnavailable')
  const recipients = await prisma.newsletterRecipient.findMany({ where: { campaignId: campaign.id } })
  assert.deepEqual(recipients.map((row) => row.state), ['pending', 'pending'],
    'nothing reached a mail server, so both recipients wait for the next batch')
})
