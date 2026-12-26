import assert from 'node:assert/strict'
import test from 'node:test'
import { buildOutboundMime, parseInboundEmail } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { loadConfig } from '@nessie/config'
import { disconnectPrismaClient } from '@nessie/db'
import type { FileService } from '@nessie/runtime'
import { DOCUMENT_PUBLIC_LINK_PATHS, formatEmailDocumentAddress } from '@nessie/schemas'
import {
  admitOutboxScheduleMediaPublication, createLivePersonDisplayResolver, prepareOutboxItems, type ConnectedMailDeps,
} from '@nessie/team-admin'
import { revokeDocumentPublicLink } from '@nessie/team-admin/document-public-links'
import Fastify from 'fastify'

import { createOutboxWorkerSenders } from '../../worker/src/control/outbox/register.js'
import { sendScheduledOutboxItem } from '../../worker/src/control/outbox/send-scheduled.js'
import { registerCommsOutboxRoutes } from '../src/routes/comms/outbox.js'
import { registerEmailMediaRoutes } from '../src/routes/email-media.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Outbox Send now shares a team document, and a scheduled copy refuses its revoked link', async (t) => {
  const origin = 'https://admin.example.test'
  const savedOrigin = process.env.NESSIE_ADMIN_PUBLIC_URL
  process.env.NESSIE_ADMIN_PUBLIC_URL = origin
  t.after(async () => {
    if (savedOrigin === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_ADMIN_PUBLIC_URL = savedOrigin
    await disconnectPrismaClient()
  })
  await withFixture(async (f) => {
    const { prisma, organizationId, teamId, memberId, endpointId } = f
    await seedDefaultPolicies(prisma, organizationId, memberId)
    await enableCommsMonitor(f)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    const encryptionKeyRing = 'isolated-outbox-document-fixture'
    const authSecret = 'isolated-outbox-thread-fixture'
    await prisma.mailboxConnectionCredential.create({ data: { connectionId: f.mailboxId,
      secretCiphertext: sealSecret(encryptionKeyRing, 'fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
    } })
    const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    const space = await prisma.knowledgeSpace.create({ data: { organizationId, projectId,
      name: 'Team Documents', visibility: 'organization', createdBy: memberId, writeRestricted: true } })
    await prisma.knowledgeSpaceMember.create({ data: { organizationId, spaceId: space.id, userId: memberId } })
    const page = await prisma.knowledgePage.create({ data: { organizationId, projectId, teamId, spaceId: space.id,
      title: 'Spring catalogue', createdBy: memberId, visibility: 'organization' } })
    await prisma.knowledgePageVersion.create({ data: {
      pageId: page.id, versionNumber: 1, authorType: 'user', authorId: memberId, body: '# Spring catalogue',
    } })
    const address = formatEmailDocumentAddress({ spaceId: space.id, pageId: page.id })
    const message = { body: '[Spring catalogue](' + address + ')', subject: 'Our spring catalogue' }
    const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Outbox editor' } })
    const { created: items } = await prisma.$transaction((tx) => prepareOutboxItems(tx, {
      organizationId, teamId, endpointId, agentId: agent.id, channel: 'email', now: new Date(),
      request: { title: 'Share the spring catalogue' }, requestedByUserId: memberId, runId: null, threadId: null,
      messages: ['first@example.test', 'later@example.test'].map(address => ({ ...message,
        reason: 'They asked for the catalogue.', to: { address, name: 'Catalogue reader' } })),
    }))
    assert.equal(items.length, 2)
    const [sendNow, sendLater] = items
    const app = Fastify()
    const files = {} as FileService
    const defaults = loadConfig()
    const config = { ...defaults, mode: 'local' as const, auth: { ...defaults.auth, secret: authSecret } }
    const admitted = actor(organizationId, memberId, teamId)
    const actorContext = { ...admitted, tenant: { ...admitted.tenant, projectId } }
    const deps = { ...commsRouteDeps(f, memberId), config, authSecret, encryptionKeyRing, fileService: files,
      personDisplays: createLivePersonDisplayResolver(), requireActorContext: () => actorContext,
      allowedCorsOrigins: new Set([origin]), parseHeaderValue: (value: string | string[] | undefined) =>
        typeof value === 'string' ? value : value?.[0], isJsonContentType: () => true,
      rateLimiter: createRateLimiter(prisma) }
    const messages: string[] = []
    const sendMailbox: NonNullable<ConnectedMailDeps['sendMailbox']> = async (_endpoint, mail) => {
      messages.push(buildOutboundMime({ ...mail, fromAddress: 'sender@example.test' }))
    }
    registerEmailMediaRoutes(app, deps)
    registerCommsOutboxRoutes(app, deps, null, { sendMailbox })
    const post = (url: string, payload: Record<string, unknown>) => app.inject({
      method: 'POST', url, headers: { origin }, payload,
    })
    const check = async (state: 'willShare' | 'shared') => {
      const res = await post('/api/v1/comms/email-media/check', { body: message.body })
      assert.equal(res.statusCode, 200, res.body)
      assert.deepEqual(res.json().data, { documents: [{ pageId: page.id, title: page.title, state }], refusals: [] })
    }
    const checkHeld = async () => {
      assert.equal(await prisma.documentPublicLink.count({ where: { pageId: page.id } }), 0)
      const held = await prisma.outboxItem.findUniqueOrThrow({ where: { id: sendNow!.id } })
      assert.equal(held.status, 'to_review')
      assert.equal(held.revision, 0)
      assert.equal(held.sendKey, null)
      assert.equal(held.scheduleId, null)
      assert.equal(messages.length, 0)
    }
    try {
      await check('willShare')
      await assert.rejects(prisma.$transaction(tx => admitOutboxScheduleMediaPublication(tx,
        { organizationId, teamId, userId: memberId }, sendNow!.id, {
          actor: actor(organizationId, f.outsiderId, teamId), expectedRevision: 0, message,
          now: new Date(), sendAt: new Date(Date.now() + 120_000),
        })), { code: 'OUTBOX_NOT_AUTHORIZED' })
      await checkHeld()
      for (const [offset, reason] of [
        [-60_000, 'OUTBOX_SCHEDULE_IN_PAST'], [91 * 86_400_000, 'OUTBOX_SCHEDULE_TOO_FAR'],
      ] as const) {
        const refused = await post(`/api/v1/comms/outbox/items/${sendNow!.id}/schedule`, {
          expectedRevision: 0, message, sendAt: new Date(Date.now() + offset).toISOString(),
        })
        assert.equal(refused.statusCode, 400, refused.body)
        assert.ok(refused.body.includes(reason), refused.body)
        await checkHeld()
      }
      const suppression = await prisma.newsletterSuppression.create({ data: {
        organizationId, teamId, email: 'blocked@example.test', kind: 'unsubscribed', scopeKey: 'all',
      } })
      for (const action of ['send', 'schedule']) {
        const blocked = await post(`/api/v1/comms/outbox/items/${sendNow!.id}/${action}`, {
          expectedRevision: 0, message: { ...message, cc: 'blocked@example.test' },
          ...(action === 'schedule' ? { sendAt: new Date(Date.now() + 120_000).toISOString() } : {}),
        })
        assert.equal(blocked.statusCode, 409, blocked.body)
        assert.match(blocked.body, /OUTBOX_SEND_FAILED/)
        await checkHeld()
      }
      await prisma.newsletterSuppression.delete({ where: { id: suppression.id } })
      const sent = await post(`/api/v1/comms/outbox/items/${sendNow!.id}/send`, { expectedRevision: 0, message })
      assert.equal(sent.statusCode, 200, sent.body)
      assert.equal(sent.json().data.status, 'sent')
      const link = await prisma.documentPublicLink.findFirstOrThrow({ where: { pageId: page.id, revokedAt: null } })
      assert.equal(link.createdById, memberId)
      const publicAddress = origin + DOCUMENT_PUBLIC_LINK_PATHS.page(link.token)
      const mail = await parseInboundEmail(Buffer.from(messages[0]!))
      assert.ok(mail.htmlBody?.includes(`<a href="${publicAddress}"`))
      assert.ok(mail.htmlBody?.includes('<table'))
      assert.ok(!mail.htmlBody?.includes(address))
      await check('shared')

      const sendAt = new Date(Date.now() + 60_000)
      const scheduled = await post(`/api/v1/comms/outbox/items/${sendLater!.id}/schedule`, {
        expectedRevision: 0, message, sendAt: sendAt.toISOString(),
      })
      assert.equal(scheduled.statusCode, 200, scheduled.body)
      const { scheduleId } = await prisma.outboxItem.findUniqueOrThrow({ where: { id: sendLater!.id } })
      assert.ok(scheduleId)
      assert.equal(await revokeDocumentPublicLink(prisma, { organizationId, teamId,
        userId: memberId, actorContext }, page.id, false), null)
      const workerSenders = createOutboxWorkerSenders({ prisma, config, encryptionKeyRing, fileService: files })
      const outcome = await sendScheduledOutboxItem({ prisma, now: () => sendAt,
        senders: (input) => {
          const sender = workerSenders(input)
          assert.ok(sender.email?.emailDocumentLinks)
          return { ...sender, email: { ...sender.email, sendMailbox } }
        } }, { itemId: sendLater!.id, scheduleId })
      assert.equal(outcome, 'returned')
      const returned = await prisma.outboxItem.findUniqueOrThrow({ where: { id: sendLater!.id } })
      assert.equal(returned.status, 'to_review')
      assert.equal(returned.failureCode, 'media')
      assert.equal(messages.length, 1)
      assert.equal(await prisma.documentPublicLink.count({ where: { pageId: page.id, revokedAt: null } }), 0)
    } finally {
      await app.close()
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `outbox-send:${sendLater!.id}:` } } })
    }
  })
})
