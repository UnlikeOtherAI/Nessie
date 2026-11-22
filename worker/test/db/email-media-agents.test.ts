import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { signOutgoingMail } from '@nessie/team-admin'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/runtime'
import { fileServiceFor } from '../../src/run/file-service.js'
import { runClientsMessagePrepareTool, runClientsMessageReviseTool } from '../../src/run/pa-tools/clients-outbox-tool.js'
import { agentEmailMedia } from '../../src/run/pa-tools/email-body-media.js'
import { runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { runMailboxSendTool } from '../../src/run/pa-tools/mailbox-tools.js'
import { approveEmailReply, conversationOf, message as inboundMail, replyToken,
  withEmail, withSmtp } from './clients-email-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg==', 'base64')

dbTest('agent email media publishes a Documents picture, retains its source and requires a person to share the card',
  async (t) => {
    const previousStoragePath = process.env.NESSIE_STORAGE_LOCAL_PATH
    const previousStorageProvider = process.env.NESSIE_STORAGE_PROVIDER
    const previousAdminOrigin = process.env.NESSIE_ADMIN_PUBLIC_URL
    const storagePath = await mkdtemp(join(tmpdir(), 'nessie-email-media-agents-'))
    process.env.NESSIE_STORAGE_LOCAL_PATH = storagePath
    process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
    process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://work.example.test'
    t.after(async () => {
      for (const [name, previous] of Object.entries({ NESSIE_STORAGE_LOCAL_PATH: previousStoragePath,
        NESSIE_STORAGE_PROVIDER: previousStorageProvider, NESSIE_ADMIN_PUBLIC_URL: previousAdminOrigin })) {
        if (previous === undefined) delete process.env[name]
        else process.env[name] = previous
      }
      await rm(storagePath, { recursive: true, force: true })
    })
    await withEmail(async fixture => {
      const { prisma, organizationId, teamId, memberId } = fixture
      const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
      const scope = { organizationId, teamId, projectId }
      await fixture.grant('on_request', fixture.endpointId)
      await fixture.activate()
      const context = fixture.toolContext({ wake: false })
      context.runContext = undefined
      const sharedRoom = await prisma.channel.create({ data: { ...scope, label: 'Brewery', slug: randomUUID(),
        visibility: 'public', agentBindings: { create: { agentId: fixture.agentId } } } })
      context.channel.id = sharedRoom.id
      const files = fileServiceFor(prisma)
      const storePicture = () => files.store({ organizationId, uploaderId: memberId, filename: 'brewery.png',
        mime: 'image/png', body: Readable.from([png]), scope,
        attribution: { organizationId, actorType: 'user', actorId: memberId } })
      const { attachment } = await storePicture()
      const space = await prisma.knowledgeSpace.create({ data: { ...scope, visibility: 'team',
        name: 'Brewery documents', createdBy: memberId } })
      const createPage = async (title: string, data: { attachmentId?: string; body?: string }) => {
        const page = await prisma.knowledgePage.create({ data: { ...scope, visibility: 'team',
          spaceId: space.id, title, kind: data.attachmentId ? 'file' : 'document', createdBy: memberId } })
        const version = await prisma.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
          authorType: 'user', authorId: memberId, ...data } })
        await prisma.knowledgePage.update({ where: { id: page.id },
          data: { status: 'published', publishedVersionId: version.id } })
        return page
      }
      await createPage('Fotka pivovaru', { attachmentId: attachment.id })
      const guide = await createPage('Guide de dégustation', { body: 'Bienvenue à la brasserie.' })
      const photo = `![Fotka pivovaru](/api/attachments/${attachment.id})`
      const body = `Dobrý den!\n\n${photo}\n\n[Guide de dégustation](/documents/${space.id}/${guide.id})`
      const prepare = (words: string) => runClientsMessagePrepareTool(context, {
        endpointId: fixture.endpointId, request: randomUUID(), messages: [{
          body: words, subject: 'Bienvenue', to: { name: 'Brewery guest', address: 'guest@example.test' },
          reason: 'Tasting invitation',
        }],
      })
      await assert.rejects(prepare(`![Cizí obrázek](/api/attachments/${randomUUID()})`),
        /Not prepared.*Cizí obrázek.*Choose another picture/u)
      await prepare(body)
      const item = await prisma.outboxItem.findFirstOrThrow({ where: { organizationId } })
      assert.equal(item.body, body)
      assert.equal(await prisma.emailBodyImage.count({ where: { sourceAttachmentId: attachment.id } }), 1)
      assert.equal(await prisma.documentPublicLink.count({ where: { pageId: guide.id } }), 0)
      assert.ok(context.consumedSources?.list().some(s => s.scopeType === 'team' && s.scopeId === teamId))
      assert.ok(context.consumedSources?.admittedVersions?.().some(source => source.kind === 'knowledge_version'))
      await prisma.outboxItem.update({ where: { id: item.id }, data: { status: 'with_agent' } })
      const play = body.replace(`${attachment.id})`, `${attachment.id}#play)`)
      await runClientsMessageReviseTool({ ...context, toolCallId: randomUUID() }, {
        messages: [{ itemId: item.id, body: play, subject: 'Bonjour' }],
      })
      assert.equal(await prisma.emailBodyImage.count({ where: { sourceAttachmentId: attachment.id } }), 2)
      const send = agentEmailMedia(context, 'send')
      await assert.rejects(send.prepare(body), /Not sent.*Guide de dégustation.*no active public link/u)
      await fixture.grant('draft', fixture.endpointId)
      await fixture.sync([inboundMail()])
      const conversation = await conversationOf(fixture)
      const reply = fixture.toolContext({ conversationId: conversation.id })
      reply.channel.id = sharedRoom.id
      const args = { replyToken: await replyToken(reply), text: body }
      await assert.rejects(runClientsReplyTool(reply, args), /Not sent.*Guide de dégustation.*no active public link/u)
      const connected = await prisma.mailboxConnection.create({ data: { organizationId, teamId,
        label: 'Unaffiliated mail', address: 'tasting@example.test', username: 'tasting@example.test',
        imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465,
        smtpSecurity: 'tls', createdByUserId: memberId, status: 'active',
        credential: { create: { secretCiphertext: sealSecret(META_WORKER_ENCRYPTION, 'email-media-test',
          AT_REST_SECRET_PURPOSE.mailboxCredential) } },
      } })
      await prisma.mailboxConnectionAgentAccess.create({ data: { organizationId, connectionId: connected.id,
        agentId: fixture.agentId, grantedByUserId: memberId } })
      const standalone = { connectionId: connected.id, to: ['guest@example.test'], subject: 'Bienvenue', text: body }
      await assert.rejects(runMailboxSendTool(context, standalone), /Not sent.*Guide de dégustation.*no active public link/u)
      const token = randomBytes(32).toString('base64url')
      await prisma.documentPublicLink.create({ data: { organizationId, teamId, pageId: guide.id,
        token, createdById: memberId } })
      await send.prepare(body)
      const signed = await signOutgoingMail(prisma, { organizationId, teamId, body, kind: 'mailbox',
        mailboxId: fixture.mailboxId, address: fixture.address, author: { kind: 'agent', agentId: fixture.agentId },
        mediaAuthority: send.mediaAuthority, documentLinks: send.documentLinks })
      assert.match(signed.html ?? '', /<img src="cid:img-[a-f0-9-]+@nessie"/u)
      assert.ok(signed.html?.includes(token))
      await approveEmailReply(fixture, reply, args)
      await withSmtp(async (smtp, received) => {
        context.commsMailboxSend = smtp
        reply.commsMailboxSend = smtp
        const rejected = `![Photo privée](/api/attachments/${randomUUID()})`
        await assert.rejects(runClientsReplyTool(reply, { ...args, text: rejected }), /Not sent.*Photo privée/u)
        await assert.rejects(runMailboxSendTool(context, { ...standalone, text: rejected }), /Not sent.*Photo privée/u)
        assert.equal(received.length, 0)
        assert.equal((await runClientsReplyTool(reply, args)).outputPreview, 'Sent to the customer.')
        assert.match((await runMailboxSendTool(context, standalone)).outputPreview, /^Sent from/u)
        assert.equal(received.length, 2)
        for (const raw of received) assert.match(raw, /Content-ID: <img-[a-f0-9-]+@nessie>/u)
      })

      const room = await prisma.channel.create({ data: { ...scope, label: 'Private pictures',
        slug: randomUUID(), visibility: 'private' } })
      const thread = await prisma.thread.create({ data: { channelId: room.id, title: 'Photos' } })
      const message = await prisma.message.create({ data: { threadId: thread.id, role: 'user',
        userId: memberId, content: 'Photo privée' } })
      const privatePicture = (await storePicture()).attachment
      await prisma.attachment.update({ where: { id: privatePicture.id }, data: { messageId: message.id } })
      context.channel.id = room.id
      await assert.rejects(prepare(`![Photo privée](/api/attachments/${privatePicture.id})`), /nothing was prepared/ui)
      assert.equal(await prisma.emailBodyImage.count({ where: { sourceAttachmentId: privatePicture.id } }), 0)
      await prisma.emailBodyImage.deleteMany({ where: { organizationId } })
      await prisma.storageUsageEvent.deleteMany({ where: { organizationId } })
      await prisma.attachment.deleteMany({ where: { organizationId } })
    })
  })
