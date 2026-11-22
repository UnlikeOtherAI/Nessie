import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parseInboundEmail } from '@nessie/agent-mail'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import { loadConfig } from '@nessie/config'
import { readEmailPictureForPerson } from '@nessie/dashboard'
import { disconnectPrismaClient } from '@nessie/db'
import { createFileService, getStorage } from '@nessie/runtime'
import { DEFAULT_SALES_STAGES, DOCUMENT_PUBLIC_LINK_PATHS, formatEmailDocumentAddress } from '@nessie/schemas'
import { createLivePersonDisplayResolver, prepareOutboxItems } from '@nessie/team-admin'
import Fastify from 'fastify'

import { withSmtp } from '../../worker/test/db/clients-email-smtp-fixture.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerCommsOutboxRoutes } from '../src/routes/comms/outbox.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg=='
const site = 'https://admin.example.test'

databaseTest('a paired credential uploads an email picture, edits and sends a reviewed draft over HTTP', async () => {
  const previous = process.env.NESSIE_ADMIN_PUBLIC_URL
  process.env.NESSIE_ADMIN_PUBLIC_URL = site
  try {
    await withFixture(async (f) => withSmtp(async (deliver, received) => {
      const html: string[] = []
      const sendMailbox: typeof deliver = async (...args) => {
        await deliver(...args)
        html.push(args[1].html ?? '')
      }
      const { prisma, organizationId, teamId, memberId, endpointId } = f
      await seedDefaultPolicies(prisma, organizationId, memberId)
      await enableCommsMonitor(f)
      await prisma.teamMember.update({ where: { teamId_userId: { teamId, userId: memberId } }, data: { role: 'admin' } })
      await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
      await prisma.mailboxConnection.update({ where: { id: f.mailboxId }, data: { smtpPort: 465, smtpSecurity: 'tls' } })
      const encryptionKeyRing = 'isolated-outbox-mcp-encryption-root'
      const authSecret = 'isolated-outbox-mcp-authentication-secret'
      await prisma.mailboxConnectionCredential.create({ data: { connectionId: f.mailboxId,
        secretCiphertext: sealSecret(encryptionKeyRing, 'fixture-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
      } })
      const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
      await prisma.projectMember.create({ data: { projectId, userId: memberId } })
      const space = await prisma.knowledgeSpace.create({ data: { organizationId, projectId,
        name: 'Team Documents', visibility: 'organization', createdBy: memberId, writeRestricted: true } })
      await prisma.knowledgeSpaceMember.create({ data: { organizationId, spaceId: space.id, userId: memberId } })
      const page = await prisma.knowledgePage.create({ data: { organizationId, projectId, teamId, spaceId: space.id,
        title: 'Spring catalogue', createdBy: memberId, visibility: 'organization' } })
      await prisma.knowledgePageVersion.create({ data: {
        pageId: page.id, versionNumber: 1, authorType: 'user', authorId: memberId, body: '# Spring catalogue',
      } })
      const address = formatEmailDocumentAddress({ spaceId: space.id, pageId: page.id })
      const draftAgent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Draft editor' } })
      const prepared = await prisma.$transaction((tx) => prepareOutboxItems(tx, {
        organizationId, teamId, endpointId, agentId: draftAgent.id, channel: 'email', now: new Date(),
        request: { title: 'Share the catalogue' }, requestedByUserId: memberId, runId: null, threadId: null,
        messages: ['buyer@example.test', 'review@example.test'].map(address => ({
          body: 'Original draft words', subject: 'Old subject', reason: 'Customer requested it.',
          to: { address, name: 'Catalogue reader' },
        })),
      }))
      const [item, browserItem] = prepared.created
      const mint = (scopes: Parameters<typeof mintAgentAccessCredential>[1]['scopes']) =>
        mintAgentAccessCredential(prisma, { organizationId, teamId, projectId, userId: memberId,
          scopes, label: 'Outbox verification' })
      const { token } = await mint(['clients_read', 'clients_write', 'clients_send'])
      const { token: unscoped } = await mint(['boards_read'])
      const app = Fastify()
      const path = await mkdtemp(join(tmpdir(), 'nessie-mcp-outbox-'))
      try {
        const fileService = createFileService({ prisma, maxUploadBytes: 10 * 1024 * 1024,
          storage: getStorage({ provider: 'filesystem', localPath: path }) })
        const config = { ...loadConfig(), mode: 'local' as const }
        const rateLimiter = createRateLimiter(prisma)
        const person = actor(organizationId, memberId, teamId)
        const actorContext = { ...person, tenant: { ...person.tenant, projectId } }
        const deps = { ...commsRouteDeps(f, memberId), config, authSecret, encryptionKeyRing, fileService,
          personDisplays: createLivePersonDisplayResolver(), requireActorContext: (request: { actorContext?: typeof person }) =>
            request.actorContext ?? null,
          allowedCorsOrigins: new Set([site]), parseHeaderValue: (value: string | string[] | undefined) =>
            typeof value === 'string' ? value : value?.[0], isJsonContentType: () => true, rateLimiter }
        registerGlobalAuthHook(app, { prisma, config, rateLimiter, authenticateRequest: async (request) => {
          request.actorContext = actorContext
          return true
        } })
        registerCommsOutboxRoutes(app, deps, null, { sendMailbox })
        registerMcpEndpointRoutes(app, deps, undefined, createMcpClientsRuntime(deps, {
          sms: null, meta: null, stages: commsStagesReaderFor(deps), outboxTransport: { sendMailbox },
        }))
        const origin = await app.listen({ host: '127.0.0.1', port: Number(process.env.MCP_OUTBOX_TEST_PORT ?? 0) })
        const call = async (name: string, args: Record<string, unknown> = {}, bearer = token) => {
          const response = await fetch(origin + '/mcp', { method: 'POST', signal: AbortSignal.timeout(30_000),
            headers: { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream',
              'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18', connection: 'close' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
          })
          const body = await response.text()
          assert.equal(response.status, 200, body)
          const data = body.split('\n').find(line => line.startsWith('data: '))
          assert.ok(data, body)
          const result = JSON.parse(data.slice(6)).result
          assert.ok(result, body)
          const payload = result.content[0].text as string
          assert.ok(payload.startsWith('{'), `${name}: ${payload}`)
          return JSON.parse(payload)
        }
        const readComms = (suffix: string) => fetch(origin + '/api/comms/' + suffix).then(async response => {
          assert.equal(response.status, 200)
          return (await response.json()).data
        })
        const read = (suffix: string) => readComms('outbox/' + suffix)
        const itemId = item!.id
        const upload = { mime: 'image/png', filename: 'photo.png', contentBase64: png }
        const picture = await call('nessie_clients_file_upload', upload)
        assert.ok(picture.attachmentId, JSON.stringify(picture))
        assert.equal((await readEmailPictureForPerson(prisma, actorContext, teamId)(picture.attachmentId))?.uploaderId,
          memberId)
        const file = { mime: 'text/plain', filename: 'catalogue.txt',
          contentBase64: Buffer.from('Catalogue notes').toString('base64') }
        const syntheticKey = ['-----BEGIN PRIVATE KEY-----', 'fixture', '-----END PRIVATE KEY-----'].join('\n')
        const blockedFile = await call('nessie_clients_file_upload', { ...file, filename: 'intercepted.txt',
          contentBase64: Buffer.from(syntheticKey).toString('base64') })
        assert.equal(blockedFile.code, 'SECRET_INTERCEPTED')
        assert.equal(await prisma.attachment.count({ where: { organizationId, filename: 'intercepted.txt' } }), 0)
        const attachment = await call('nessie_clients_file_upload', file)
        assert.ok(attachment.attachmentId)
        assert.equal(attachment.markdown, undefined)
        assert.equal((await call('nessie_clients_file_upload', file, unscoped)).scope, 'clients_write')
        const foreignAttachment = await prisma.attachment.findUniqueOrThrow({ where: { id: attachment.attachmentId } })
        await prisma.attachment.update({ where: { id: foreignAttachment.id }, data: { uploaderId: f.outsiderId } })
        const refusedAttachment = await call('nessie_clients_email_start', { endpointId, to: 'buyer@example.test',
          body: 'Here is the file.', subject: 'Catalogue notes', attachmentIds: [foreignAttachment.id] })
        assert.equal(refusedAttachment.code, 'ATTACHMENTS_UNAVAILABLE')
        const body = picture.markdown + '\n\n[Spring catalogue](' + address + ')'
        const check = await call('nessie_clients_email_media_check', { body })
        assert.deepEqual(check, { documents: [{ pageId: page.id, title: page.title, state: 'willShare' }], refusals: [] })
        const edit = { itemId, expectedRevision: 0, message: { subject: 'Revised catalogue', body } }
        const saved = await call('nessie_clients_outbox_update', edit)
        assert.equal(saved.message?.body, body, JSON.stringify(saved))
        assert.equal((await read('items/' + itemId)).message.subject, edit.message.subject)
        const stale = await call('nessie_clients_outbox_update', { ...edit, message: { ...edit.message, body: 'Stale' } })
        assert.equal(stale.code, 'OUTBOX_REVISION_CONFLICT')
        const ref = { itemId, expectedRevision: saved.revision }
        const blocked = await call('nessie_clients_outbox_email_send', ref)
        assert.equal(blocked.code, 'OUTBOX_SEND_FAILED')
        assert.equal(blocked.details.refusals[0].code, 'EMAIL_DOCUMENT_NOT_SHARED')
        assert.equal(await prisma.documentPublicLink.count({ where: { pageId: page.id } }), 0)
        assert.equal(received.length, 0)
        const humanSent = await fetch(origin + '/api/comms/outbox/items/' + browserItem!.id + '/send', {
          method: 'POST', headers: { origin: site, 'content-type': 'application/json' },
          body: JSON.stringify({ expectedRevision: 0, message: { subject: 'Share catalogue', body } }),
        })
        assert.equal(humanSent.status, 200, await humanSent.text())
        const link = await prisma.documentPublicLink.findFirstOrThrow({ where: { pageId: page.id, revokedAt: null } })
        const scheduled = await call('nessie_clients_outbox_email_send', { ...ref,
          sendAt: new Date(Date.now() + 90_000).toISOString() })
        assert.equal(scheduled.status, 'scheduled', JSON.stringify(scheduled))
        const unscheduled = await call('nessie_clients_outbox_unschedule', { itemId, expectedRevision: scheduled.revision })
        assert.equal(unscheduled.status, 'to_review')
        const skipped = await call('nessie_clients_outbox_skip', { itemId, expectedRevision: unscheduled.revision })
        assert.equal(skipped.status, 'skipped')
        const restored = await call('nessie_clients_outbox_restore', { itemId, expectedRevision: skipped.revision })
        assert.equal(restored.status, 'to_review')
        const sent = await call('nessie_clients_outbox_email_send', { itemId, expectedRevision: restored.revision })
        assert.equal(sent.status, 'sent', JSON.stringify(sent))
        assert.equal((await read('items/' + itemId)).status, 'sent')
        const mail = await parseInboundEmail(Buffer.from(received[1]!))
        assert.equal(mail.subject, 'Revised catalogue')
        assert.match(html[1]!, /<img\b[^>]*src="cid:img-/)
        assert.ok(mail.attachments.some(part => part.inline && part.contentId?.startsWith('img-')))
        assert.ok(mail.htmlBody?.includes(site + DOCUMENT_PUBLIC_LINK_PATHS.page(link.token)))
        assert.match(mail.htmlBody ?? '', /<table/)
        assert.equal(received.length, 2)
        const ownFile = await call('nessie_clients_file_upload', file)
        const started = await call('nessie_clients_email_start', { endpointId, to: 'new-buyer@example.test', body,
          subject: 'Catalogue with notes', attachmentIds: [ownFile.attachmentId] })
        assert.ok(started.messageId, JSON.stringify(started))
        const firstMail = await parseInboundEmail(Buffer.from(received[2]!))
        assert.equal(firstMail.subject, 'Catalogue with notes')
        assert.match(html[2]!, /<img\b[^>]*src="cid:img-/)
        assert.ok(firstMail.htmlBody?.includes(site + DOCUMENT_PUBLIC_LINK_PATHS.page(link.token)))
        assert.equal(firstMail.attachments.find(part => part.filename === 'catalogue.txt')?.content.toString(),
          'Catalogue notes')
        assert.equal((await prisma.attachment.findUniqueOrThrow({ where: { id: ownFile.attachmentId } })).commsMessageId,
          started.messageId)

        const conversation = await prisma.commsConversation.update({ where: { id: f.conversationId },
          data: { assignedUserId: memberId, state: 'needs_reply' } })
        const inbound = await prisma.commsMessage.create({ data: { conversationId: f.conversationId, streamId: f.streamId,
          kind: 'inbound', body: 'Is the catalogue available?', salesInboundKind: 'customer', providerMessageId: randomUUID(),
          rfcMessageId: '<question@example.test>', occurredAt: new Date() } })
        const target = { conversationId: f.conversationId, streamId: f.streamId, expectedRevision: conversation.revision,
          expectedSendFenceRevision: conversation.sendFenceRevision, inReplyToMessageId: inbound.id }
        const followup = { ...target, idempotencyKey: randomUUID(), message: { body: 'Yes, here it is.' } }
        const drafted = await call('nessie_clients_outbox_followup_prepare', followup)
        assert.ok(drafted.id, JSON.stringify(drafted))
        assert.equal((await read('items/' + drafted.id)).message.body, followup.message.body)
        assert.equal((await call('nessie_clients_reply_send', { ...target, body: '',
          attachmentIds: [foreignAttachment.id] })).code, 'ATTACHMENTS_UNAVAILABLE')

        const rules = await call('nessie_clients_outbox_lifecycle_get')
        assert.deepEqual(rules, await read('lifecycle'))
        const stages = DEFAULT_SALES_STAGES.map(stage => stage.key === 'cold' ? { ...stage, label: 'Reached' } : stage)
        const lifecycle = { stages, version: rules.version }
        assert.equal((await call('nessie_clients_outbox_lifecycle_update', lifecycle)).version, rules.version + 1)
        assert.deepEqual((await read('lifecycle')).stages, stages)
        const stageRef = { conversationId: f.conversationId, streamId: f.streamId }
        const stageRoute = `conversations/${f.conversationId}/lifecycle?streamId=${f.streamId}`
        const stage = await call('nessie_clients_outbox_conversation_stage_get', stageRef)
        assert.ok(Number.isInteger(stage.generation), JSON.stringify(stage))
        assert.deepEqual(stage, await readComms(stageRoute))
        const correction = { ...stageRef, stage: 'cold', expectedGeneration: stage.generation }
        const changedStage = await call('nessie_clients_outbox_conversation_stage_set', correction)
        assert.equal(changedStage.stage, 'cold', JSON.stringify(changedStage))
        assert.equal((await readComms(stageRoute)).generation, changedStage.generation)
        assert.equal((await call('nessie_clients_outbox_conversation_stage_set', correction)).code,
          'OUTBOX_REVISION_CONFLICT')
        assert.equal((await call('nessie_clients_outbox_conversation_stage_get', {
          ...stageRef, streamId: randomUUID(),
        })).code, 'OUTBOX_ITEM_NOT_FOUND')
        const back = { itemId, expectedRevision: sent.revision, note: 'Revise it', everyWaiting: false }
        assert.equal((await call('nessie_clients_outbox_send_back', back)).code, 'OUTBOX_NOT_ANSWERABLE')
        assert.equal((await call('nessie_clients_outbox_sms_send', ref)).code, 'OUTBOX_CHANNEL_UNSUPPORTED')
        assert.equal((await call('nessie_clients_email_link_preview', { url: 'https://example.invalid/video' })).code,
          'EMAIL_PICTURE_UNAVAILABLE')

        const cases = [
          ['item_get', { itemId }, 'clients_read'],
          ['summary', {}, 'clients_read'],
          ['request_get', { requestId: prepared.request.id }, 'clients_read'],
          ['versions_list', { itemId }, 'clients_read'],
          ['version_get', { itemId, version: 1 }, 'clients_read'],
          ['lifecycle_get', {}, 'clients_read'],
          ['lifecycle_update', lifecycle, 'clients_write'],
          ['conversation_stage_get', stageRef, 'clients_read'],
          ['conversation_stage_set', correction, 'clients_write'],
          ['followup_prepare', followup, 'clients_write'],
          ['send_back', back, 'clients_write'],
          ['skip', ref, 'clients_write'],
          ['restore', ref, 'clients_write'],
          ['unschedule', ref, 'clients_write'],
          ['update', edit, 'clients_write'],
          ['sms_send', ref, 'clients_send'],
          ['email_send', ref, 'clients_send'],
        ] as const
        for (const [suffix, args, scope] of cases) {
          assert.equal((await call('nessie_clients_outbox_' + suffix, args, unscoped)).scope, scope, suffix)
        }
        for (const [suffix, args, scope] of [
          ['media_check', { body }, 'clients_read'],
          ['link_preview', { url: 'https://example.test/video' }, 'clients_write'],
        ] as const) {
          assert.equal((await call('nessie_clients_email_' + suffix, args, unscoped)).scope, scope, suffix)
        }
        assert.equal((await call('nessie_clients_outbox_item_get', { itemId })).status, 'sent')
        assert.deepEqual(await call('nessie_clients_outbox_summary'), await read('summary'))
        assert.deepEqual(await call('nessie_clients_outbox_request_get', { requestId: prepared.request.id }),
          await read('requests/' + prepared.request.id))
        assert.deepEqual(await call('nessie_clients_outbox_versions_list', { itemId }),
          await read('items/' + itemId + '/versions'))
        assert.deepEqual(await call('nessie_clients_outbox_version_get', { itemId, version: 1 }),
          await read('items/' + itemId + '/versions/1'))
      } finally {
        await app.close()
        await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `outbox-send:${item!.id}:` } } })
        await rm(path, { recursive: true, force: true })
      }
    }))
  } finally {
    await disconnectPrismaClient()
    if (previous === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_ADMIN_PUBLIC_URL = previous
  }
})
