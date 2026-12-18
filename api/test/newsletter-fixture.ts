import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type test from 'node:test'

import multipart from '@fastify/multipart'
import type { OutboundEmail } from '@nessie/agent-mail'
import { Prisma, PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { createPgSecretStore } from '@nessie/mcp-manage'
import { collectStream, createFileService, createUoaHumanAdmission, type Storage } from '@nessie/runtime'
import {
  NEWSLETTER_CONSENT_WRITE_TOPIC,
  NEWSLETTER_DEFAULT_STYLE,
  NewsletterAudienceSchema,
  NewsletterCampaignSchema,
  type NewsletterAudience,
  type NewsletterCampaign,
  type NewsletterEmailDocument,
} from '@nessie/schemas'
import { issueNewsletterRecipientToken } from '@nessie/team-admin'

import { registerCommsNewsletterRoutes } from '../src/routes/comms/newsletter.js'
import type { NewsletterRouteOptions } from '../src/routes/comms/newsletter-context.js'
import { registerNewsletterPublicRoutes } from '../src/routes/newsletter-public.js'
import type { RouteDeps } from '../src/routes/types.js'
import { actorFor, crmRecord, ORIGIN, seedContacts, stubCrm } from './comms-contacts-fixture.js'

/**
 * The newsletter suites' world (docs/standards/newsletter.md), on the
 * contacts fixture: team A with a manager and a responder, team B with an
 * outsider, a stub CRM, a file service over real Postgres and a map, and a
 * mailbox that keeps what it is handed. Nothing leaves the process.
 */

export const AUTH_SECRET = 'newsletter-test-auth-secret'
export const API_ORIGIN = 'https://api.example.test'
export const ROOT = '/api/v1/comms/newsletter'

/** A real one-pixel PNG, so the file service treats it as the picture it is. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64',
)

const memoryStorage = (): Storage & { blobs: Map<string, Buffer> } => {
  const blobs = new Map<string, Buffer>()
  return {
    blobs,
    putStream: async (key, body) => {
      const buffer = await collectStream(body)
      blobs.set(key, buffer)
      return { bytesWritten: buffer.length }
    },
    getStream: async (key) => (blobs.has(key) ? Readable.from(blobs.get(key) as Buffer) : null),
    put: async (key, bytes) => { blobs.set(key, bytes) },
    get: async (key) => blobs.get(key) ?? null,
    delete: async (key) => { blobs.delete(key) },
  }
}

export const email = (
  input: { button?: string; link?: string; logo?: boolean; pictureId?: string } = {},
): NewsletterEmailDocument => ({
  content: [
    ...(input.logo ? [{ props: { align: 'left' as const, id: 'logo', size: 'md' as const }, type: 'Logo' as const }] : []),
    { props: { align: 'left', id: 'heading', level: 'h1', text: 'Říjnové novinky' }, type: 'Heading' },
    {
      props: { html: `<p>See <a href="${input.link ?? 'https://acme.test/menu'}">the menu</a>.</p>`, id: 'text' },
      type: 'Text',
    },
    { props: { align: 'center', id: 'button', label: 'Order', url: input.button ?? 'https://acme.test/order' }, type: 'Button' },
    ...(input.pictureId ? [{
      props: { align: 'center' as const, alt: 'A cup', id: 'picture', link: '', pictureId: input.pictureId, width: 'full' as const },
      type: 'Picture' as const,
    }] : []),
  ],
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
})

export const newsletterWorld = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedContacts(prisma)
  const crm = stubCrm()
  const authority = await seed.authority(seed.teamA, 'deepcrm')
  await seed.authority(seed.teamB, 'deepcrm')
  const storage = memoryStorage()
  const fileService = createFileService({ prisma, storage, maxUploadBytes: 10 * 1024 * 1024 })
  const delivered: Array<{ connectionId: string; email: Omit<OutboundEmail, 'fromAddress'> }> = []
  const world = {
    /** What the mailbox does with a message; a test makes it refuse. */
    deliver: async (_connectionId: string, _email: Omit<OutboundEmail, 'fromAddress'>): Promise<void> => undefined,
    /** A request's reading, bounded so an audience takes several. */
    limits: {} as NonNullable<NewsletterRouteOptions['audienceLimits']>,
    logo: null as { body: Buffer; contentType: string } | null,
  }

  const app = Fastify()
  // As the API is built: uploads own the multipart reader everywhere but where a route says otherwise.
  await app.register(multipart, { limits: { files: 1 } })
  let current = actorFor(seed.organizationId, seed.manager.id)
  const deps = {
    prisma,
    humanAuthority: createUoaHumanAdmission(prisma),
    fileService,
    authSecret: AUTH_SECRET,
    encryptionKeyRing: 'isolated-test-encryption-key',
    requireActorContext: () => current,
    requireUserActor: () => true,
    parseHeaderValue: (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value),
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json/i.test(String(request.headers['content-type'] ?? '')),
    allowedCorsOrigins: new Set([ORIGIN]),
    config: {
      mode: 'local', api: { publicUrl: API_ORIGIN }, integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' },
    },
    sharedModelClient: null,
    mcpSecretStore: createPgSecretStore(prisma, 'isolated-test-encryption-key', { refPrefix: 'secret_mcp_' }),
  } as unknown as RouteDeps
  const options: NewsletterRouteOptions = {
    audienceLimits: world.limits,
    deliver: async (connection, message) => {
      await world.deliver(connection.id, message)
      delivered.push({ connectionId: connection.id, email: message })
    },
    fetchTeamLogo: async () => world.logo,
    resolveProvider: async () => crm.provider,
  }
  registerCommsNewsletterRoutes(app, deps, options)
  registerNewsletterPublicRoutes(app, deps)

  const campaignIds = async () => (await prisma.newsletterCampaign.findMany({
    where: { organizationId: seed.organizationId }, select: { id: true },
  })).map((row) => row.id)
  t.after(async () => {
    await app.close()
    const ids = await campaignIds()
    // Scoped to this world's own campaigns: other suites share the queue table.
    if (ids.length > 0) {
      await prisma.$executeRaw(Prisma.sql`
        DELETE FROM queue_jobs WHERE payload->>'campaignId' IN (${Prisma.join(ids)})
      `)
    }
    // An unsubscribe from everything and a resubscribe each queue the person's consent for the team.
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs WHERE topic = ${NEWSLETTER_CONSENT_WRITE_TOPIC}
         AND payload->>'teamId' IN (${seed.teamA}, ${seed.teamB})
    `)
    await prisma.agent.deleteMany({ where: { organizationId: seed.organizationId } })
    await seed.cleanup()
    await prisma.$disconnect()
  })

  const get = (url: string) => app.inject({ method: 'GET', url })
  const send = (method: 'DELETE' | 'PATCH' | 'POST' | 'PUT', url: string, payload?: unknown) => app.inject({
    method, url, headers: { origin: ORIGIN }, ...(payload === undefined ? {} : { payload: payload as object }),
  })
  let clock = Date.now() - 86_400_000

  const helpers = {
    /** A person in the stub CRM. */
    person: (recordId: string, displayName: string, emails: string[] = [`${recordId}@example.test`]) => {
      crm.records.set(recordId, crmRecord('deepcrm', recordId, { displayName, emails }))
    },
    /** A list with these records as members, in this order of joining. */
    list: async (name: string, recordIds: string[], teamId = seed.teamA, authorityId = authority.id) => {
      const list = await prisma.commsContactList.create({ data: { organizationId: seed.organizationId, teamId, name } })
      await helpers.join(list.id, recordIds, authorityId)
      return list
    },
    /** Members join a second apart, so the order a list is read in is the order given here. */
    join: async (listId: string, recordIds: string[], authorityId = authority.id, from?: Date) => {
      for (const [index, providerRecordId] of recordIds.entries()) {
        clock += 1000
        await prisma.commsContactListMember.create({
          data: { listId, authorityId, providerRecordId,
            addedAt: from ? new Date(from.getTime() + index) : new Date(clock) },
        })
      }
    },
    mailbox: (label: string, input: { status?: 'active' | 'needs_reauthorization'; teamId?: string } = {}) =>
      prisma.mailboxConnection.create({ data: {
        organizationId: seed.organizationId,
        teamId: input.teamId ?? seed.teamA,
        label,
        address: `${label.toLowerCase().replace(/\s/g, '-')}-${randomUUID().slice(0, 8)}@acme.test`,
        imapHost: 'imap.acme.test', imapPort: 993, smtpHost: 'smtp.acme.test', smtpPort: 587,
        username: 'news', status: input.status ?? 'active',
      } }),
    /** An agent the Clients channel picker would offer in team A. */
    agent: (name: string, data: Record<string, unknown> = {}) => prisma.agent.create({
      data: {
        organizationId: seed.organizationId, ownerUserId: seed.manager.id, teamId: seed.teamA, visibility: 'team',
        name, ...data,
      } as never,
      select: { id: true },
    }),
    create: async (input: { listId?: string | null; name?: string; start?: unknown } = {}) => {
      const response = await send('POST', `${ROOT}/campaigns`, {
        listId: input.listId ?? null, name: input.name ?? 'October news', start: input.start ?? { kind: 'blank' },
      })
      if (response.statusCode !== 201) throw new Error(`campaign not created: ${response.body}`)
      return NewsletterCampaignSchema.parse(response.json().data)
    },
    /** A draft with nothing missing, addressed to a list through a mailbox. */
    draft: async (input: { content?: NewsletterEmailDocument; listId: string; name?: string; senderId: string }) => {
      const created = await helpers.create({
        listId: input.listId, name: input.name, start: { content: input.content ?? email(), kind: 'content' },
      })
      const patched = await send('PATCH', `${ROOT}/campaigns/${created.id}`, {
        fromName: 'Acme Coffee', previewText: 'This month', senderConnectionId: input.senderId, subject: 'October news',
      })
      if (patched.statusCode !== 200) throw new Error(`draft not addressed: ${patched.body}`)
      return NewsletterCampaignSchema.parse(patched.json().data)
    },
    /** Asks for the audience until it is ready, as the admin does; every answer on the way is returned. */
    audience: async (campaignId: string, restart = false): Promise<NewsletterAudience[]> => {
      const answers: NewsletterAudience[] = []
      for (let turn = 0; turn < 50; turn += 1) {
        const response = await send('POST', `${ROOT}/campaigns/${campaignId}/audience`,
          restart && turn === 0 ? { restart: true } : {})
        if (response.statusCode !== 200) throw new Error(`audience refused: ${response.body}`)
        const answer = NewsletterAudienceSchema.parse(response.json().data)
        answers.push(answer)
        if (answer.state === 'ready') return answers
      }
      throw new Error('the audience never became ready')
    },
    campaign: async (id: string): Promise<NewsletterCampaign> =>
      NewsletterCampaignSchema.parse((await get(`${ROOT}/campaigns/${id}`)).json().data),
    token: (recipientId: string) => issueNewsletterRecipientToken(recipientId, AUTH_SECRET),
    jobs: (campaignId: string, topic: string) => prisma.queueJob.findMany({
      where: { topic, payload: { path: ['campaignId'], equals: campaignId } }, orderBy: { enqueuedAt: 'asc' },
    }),
    /**
     * A sent campaign as the worker leaves it: every recipient delivered. The
     * sender is another track's; these suites need what it makes true.
     */
    markSent: async (campaignId: string, sentAt = new Date()) => {
      await prisma.newsletterRecipient.updateMany({ where: { campaignId }, data: { sentAt, state: 'sent' } })
      const sent = await prisma.newsletterRecipient.count({ where: { campaignId } })
      await prisma.newsletterCampaign.update({
        where: { id: campaignId }, data: { completedAt: sentAt, sentAt, sentCount: sent, status: 'sent' },
      })
    },
  }

  return {
    ...helpers,
    app,
    as: (userId: string) => { current = actorFor(seed.organizationId, userId) },
    authority,
    blobs: storage.blobs,
    crm,
    delivered,
    deps,
    options,
    fileService,
    get,
    prisma,
    seed,
    send,
    world,
  }
}

export type NewsletterWorld = Awaited<ReturnType<typeof newsletterWorld>>

/** A Documents folder in team A with one picture in it, as the builder's uploads leave them. */
export const picturesFolder = async (world: NewsletterWorld, input: { visibility?: 'organization' | 'private' } = {}) => {
  const { fileService, prisma, seed } = world
  const project = await prisma.project.create({
    data: { organizationId: seed.organizationId, name: `Marketing ${randomUUID().slice(0, 8)}`, teamId: seed.teamA },
  })
  const space = await prisma.knowledgeSpace.create({ data: {
    organizationId: seed.organizationId, projectId: project.id, teamId: seed.teamA, name: 'Marketing Documents',
    createdBy: seed.manager.id, visibility: input.visibility ?? 'organization',
  } })
  const page = (title: string, kind: 'file' | 'folder', parentPageId: string | null) => prisma.knowledgePage.create({ data: {
    spaceId: space.id, title, kind, parentPageId, organizationId: seed.organizationId, projectId: project.id,
    createdBy: seed.manager.id,
  } })
  const assets = await page('Assets', 'folder', null)
  const folder = await page('Newsletter pictures', 'folder', assets.id)
  const file = async (title: string, mime: string, bytes: Buffer, parentPageId: string | null = folder.id) => {
    const filePage = await page(title, 'file', parentPageId)
    const stored = await fileService.store({
      attribution: { actorId: seed.manager.id, actorType: 'user', organizationId: seed.organizationId },
      body: Readable.from([bytes]),
      filename: title,
      knowledgePageId: filePage.id,
      mime,
      organizationId: seed.organizationId,
      scope: { projectId: project.id, spaceId: space.id, teamId: seed.teamA },
      uploaderId: seed.manager.id,
    })
    const version = await prisma.knowledgePageVersion.create({ data: {
      pageId: filePage.id, versionNumber: 1, attachmentId: stored.attachment.id, authorType: 'user', authorId: seed.manager.id,
    } })
    const provider = createNativeKnowledgeProvider(prisma)
    let base = { id: version.id, draftRevision: version.draftRevision }
    return {
      attachmentId: stored.attachment.id,
      pageId: filePage.id,
      versionId: version.id,
      /** Replaces the draft via the shared upload writer. */
      replace: async (next: Buffer) => {
        const again = await fileService.store({
          attribution: { actorId: seed.manager.id, actorType: 'user', organizationId: seed.organizationId },
          body: Readable.from([next]), filename: title, knowledgePageId: filePage.id, mime,
          organizationId: seed.organizationId, scope: { projectId: project.id, spaceId: space.id, teamId: seed.teamA },
          uploaderId: seed.manager.id,
        })
        const updated = await provider.addFileVersion({
          organizationId: seed.organizationId, pageId: filePage.id, attachmentId: again.attachment.id,
          authorType: 'user', authorId: seed.manager.id, expectedLatestVersionId: base.id,
          expectedDraftRevision: base.draftRevision,
        })
        if (!updated) throw new Error('Newsletter picture draft did not save')
        base = { id: updated.id, draftRevision: updated.draftRevision ?? 0 }
        return updated
      },
    }
  }
  return { assets, file, folder, picture: await file('cup.png', 'image/png', PNG), project, space }
}

/**
 * A campaign that went out to these people, as the worker leaves it: admitted
 * through the routes, then every recipient delivered.
 */
export const sentCampaign = async (
  world: NewsletterWorld,
  people: string[] = ['r1', 'r2', 'r3'],
  input: { content?: NewsletterEmailDocument; sentAt?: Date } = {},
) => {
  // A person a suite already described keeps the name and addresses it gave them.
  for (const recordId of people) if (!world.crm.records.has(recordId)) world.person(recordId, `Person ${recordId}`)
  const list = await world.list(`Regulars ${randomUUID().slice(0, 8)}`, people)
  const sender = await world.mailbox('News')
  const draft = await world.draft({ content: input.content, listId: list.id, senderId: sender.id })
  await world.audience(draft.id)
  const admitted = await world.send('POST', `${ROOT}/campaigns/${draft.id}/send`, { language: 'en-GB' })
  if (admitted.statusCode !== 200) throw new Error(`campaign not sent: ${admitted.body}`)
  await world.markSent(draft.id, input.sentAt)
  const rows = await world.prisma.newsletterRecipient.findMany({ where: { campaignId: draft.id } })
  return {
    id: draft.id,
    list,
    /** The delivery row of one of the people, by their CRM record. */
    recipient: (recordId: string) => {
      const row = rows.find((entry) => entry.providerRecordId === recordId)
      if (!row) throw new Error(`${recordId} was not sent this campaign`)
      return row
    },
    sender,
  }
}
