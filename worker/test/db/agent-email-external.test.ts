import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileServiceFor } from '../../src/run/file-service.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { FrozenHostedEmailArgsSchema } from '@nessie/schemas'
import { resolveHostedEmailSend, prepareHostedEmailApproval } from '../../src/run/execute/hosted-email-send.js'
import { createToolApprovalRequest } from '../../src/run/execute/tool-approval-requests.js'
import { queueHostedEmailSend } from '../../src/run/execute/queue-hosted-email-send.js'
import { loadAgentMailboxForRun } from '../../src/run/pa-tools/agent-email-context.js'
import { assertExternalReplyDelivery } from '../../src/control/agent-email/external-reply.js'
import { parkExternalEmailDraft } from '../../src/run/external-email-approval.js'
import { resumeExternalEmailReply } from '../../src/run/external-email-send.js'
import { runDatabaseTest } from './support.js'
import { externalEmailFixture, mailEnvironment } from './agent-email-external-fixture.js'

type Fixture = Awaited<ReturnType<typeof externalEmailFixture>>
const approve = async (f: Fixture, approvalId: string) => {
  const approval = await f.prisma.approvalRequest.update({ where: { id: approvalId },
    data: { status: 'approved', resolverId: f.seed.user.id, resolvedAt: new Date() } })
  const continuation = await f.prisma.run.create({ data: { agentId: f.seed.agent.id,
    threadId: f.context.run.threadId, status: 'running', continuationOfRunId: f.context.run.id,
    principalUserId: f.context.run.principalUserId, triggerMessageId: f.payload.messageId } })
  const context = { ...f.context, run: continuation }
  const payload = { ...f.payload, runId: continuation.id, actorContext: { ...f.payload.actorContext,
    approval: { approvalId, approvalProof: approval.continuationToken, approverId: f.seed.user.id } } }
  return { approval, context, payload }
}
const mailboxFor = (f: Fixture) => loadAgentMailboxForRun(f.prisma, { agentId: f.seed.agent.id,
  organizationId: f.seed.org.id, teamId: f.seed.team.id, userId: f.seed.user.id })
const insertLaterSender = async (f: Fixture, folder: 'inbox' | 'spam') => {
  await f.prisma.emailMessage.create({ data: { organizationId: f.seed.org.id,
    mailboxId: f.seed.mailbox.id, conversationId: f.source.conversationId, direction: 'inbound',
    receiptId: randomUUID(), rfcMessageId: `<${randomUUID()}@later.example>`, folder,
    occurredAt: new Date(Date.now() + 60_000), fromAddress: 'later@example.net',
    replyToAddress: 'redirect@example.net', subject: 'Later message', textBody: 'Later text', snippet: 'Later text',
  } })
}

for (const external of [false, true]) {
  runDatabaseTest(`${external ? 'external product' : 'hosted email_send'} freezes a readable picture and active document card`,
    async () => {
      const restore = mailEnvironment()
      const previousStoragePath = process.env.NESSIE_STORAGE_LOCAL_PATH
      const previousOrigin = process.env.NESSIE_ADMIN_PUBLIC_URL
      const storagePath = await mkdtemp(join(tmpdir(), 'nessie-hosted-rich-email-'))
      process.env.NESSIE_STORAGE_LOCAL_PATH = storagePath
      process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://work.example.test'
      const f = await externalEmailFixture(external)
      const { prisma, seed } = f
      const scope = { organizationId: seed.org.id, teamId: seed.team.id, projectId: seed.project.id }
      try {
        if (external) await createWorkerHumanAuthority(f.executionDeps, f.payload.actorContext)()
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg==',
          'base64')
        const { attachment } = await fileServiceFor(prisma).store({ ...scope, uploaderId: seed.user.id,
          body: Readable.from([png]), filename: 'map.png', mime: 'image/png', scope,
          attribution: { organizationId: seed.org.id, actorType: 'user', actorId: seed.user.id } })
        const space = await prisma.knowledgeSpace.create({ data: { ...scope, name: 'Directions',
          visibility: 'team', createdBy: seed.user.id } })
        const makePage = async (title: string, kind: 'file' | 'document', data: { body?: string; attachmentId?: string }) => {
          const page = await prisma.knowledgePage.create({ data: { ...scope, spaceId: space.id, kind,
            title, visibility: 'team', createdBy: seed.user.id } })
          const version = await prisma.knowledgePageVersion.create({ data: { pageId: page.id,
            versionNumber: 1, authorId: seed.user.id, authorType: 'user', ...data } })
          await prisma.knowledgePage.update({ where: { id: page.id },
            data: { publishedVersionId: version.id, status: 'published' } })
          return page
        }
        await makePage('Mapa pivovaru', 'file', { attachmentId: attachment.id })
        const guide = await makePage('Visite guidée', 'document', { body: 'Bienvenue.' })
        const body = `![Mapa pivovaru](/api/attachments/${attachment.id})\n\n[Visite guidée](/documents/${space.id}/${guide.id})`
        const freeze = async (text: string) => {
          if (!external) return (await resolveHostedEmailSend(prisma, f.context, f.payload.actorContext,
            { text }, 'rich-email', f.payload.messageId)).args
          await parkExternalEmailDraft(f.executionDeps, f.payload, f.context, text)
          const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { runId: f.context.run.id } })
          return FrozenHostedEmailArgsSchema.parse((approval.resumeState as { args: unknown }).args)
        }
        await assert.rejects(freeze(`![Photo privée](/api/attachments/${randomUUID()})`), /Not sent.*Photo privée/u)
        await assert.rejects(freeze(body), /Not sent.*Visite guidée.*no active public link/u)
        const token = Buffer.from(randomUUID().replaceAll('-', '').repeat(2), 'hex').toString('base64url')
        await prisma.documentPublicLink.create({ data: { organizationId: seed.org.id, teamId: seed.team.id,
          pageId: guide.id, token, createdById: seed.user.id } })
        const frozen = await freeze(body)
        assert.match(frozen.html ?? '', /cid:img-[a-f0-9-]+@nessie/u)
        assert.ok(frozen.html?.includes(token))
        assert.equal(frozen.inlineImages?.length, 1)
        assert.ok(f.context.consumedSources.admittedVersions?.().some(source => source.kind === 'knowledge_version'))
      } finally {
        await prisma.emailBodyImage.deleteMany({ where: { organizationId: seed.org.id } })
        await prisma.storageUsageEvent.deleteMany({ where: { organizationId: seed.org.id } })
        await prisma.attachment.deleteMany({ where: { organizationId: seed.org.id } })
        await f.cleanup()
        restore()
        if (previousStoragePath === undefined) delete process.env.NESSIE_STORAGE_LOCAL_PATH
        else process.env.NESSIE_STORAGE_LOCAL_PATH = previousStoragePath
        if (previousOrigin === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
        else process.env.NESSIE_ADMIN_PUBLIC_URL = previousOrigin
        await rm(storagePath, { recursive: true, force: true })
      }
    })
}

runDatabaseTest('an admitted ordinary agent reply cannot queue without an exact human approval', async () => {
  const restore = mailEnvironment(), f = await externalEmailFixture()
  try {
    await f.prisma.agentMailbox.update({ where: { id: f.seed.mailbox.id }, data: { sendPolicy: 'auto' } })
    const capability = await resolveHostedEmailSend(f.prisma, f.context, f.payload.actorContext,
      { text: 'A useful proposed reply.' }, 'unreviewed-email-call', f.payload.messageId)
    const mailbox = await mailboxFor(f)
    assert.ok(mailbox)
    await assert.rejects(queueHostedEmailSend(f.prisma, { mailbox, capability,
      organizationId: f.seed.org.id, runId: f.context.run.id }), /explicit human approval/)
    assert.equal(await f.prisma.emailMessage.count({ where: {
      mailboxId: mailbox.id, direction: 'outbound',
    } }), 0)
  } finally { await f.cleanup(); restore() }
})

runDatabaseTest('normal reviewed reply stays pinned to sender A after later clean and Spam sender B; retry adopts one send',
  async () => {
    const restore = mailEnvironment(), f = await externalEmailFixture()
    try {
      const requested = { text: 'Prosím, odpověď. Thx m8.' }
      const first = await resolveHostedEmailSend(f.prisma, f.context, f.payload.actorContext,
        requested, 'original-email-call', f.payload.messageId)
      assert.deepEqual(first.args.to, ['sender@example.com'])
      const preparation = await prepareHostedEmailApproval(f.prisma, f.context, first)
      const approval = await createToolApprovalRequest(f.prisma, { actorContext: f.payload.actorContext,
        context: f.context, args: first.args, interactive: false, messageId: f.payload.messageId,
        toolCallId: 'original-email-call', toolName: 'email_send', requiredApproverUserId: f.seed.user.id,
        prepare: preparation.emailPreparation })
      await insertLaterSender(f, 'inbox')
      await insertLaterSender(f, 'spam')
      const resumed = await approve(f, approval.id)
      const mailbox = await mailboxFor(f)
      assert.ok(mailbox)
      const send = async () => {
        const capability = await resolveHostedEmailSend(f.prisma, resumed.context, resumed.payload.actorContext,
          requested, 'different-continuation-call', f.payload.messageId)
        assert.deepEqual(capability.args.to, ['sender@example.com'])
        assert.equal(capability.args.frozenEmailSend.conversationId, f.source.conversationId)
        return queueHostedEmailSend(f.prisma, { mailbox, capability,
          organizationId: f.seed.org.id, runId: resumed.context.run.id })
      }
      const queued = await send()
      assert.equal((await send()).id, queued.id)
      const row = await f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
      assert.deepEqual(row.toAddresses, ['sender@example.com'])
      assert.equal(row.inReplyTo, f.source.rfcMessageId)
      assert.equal(row.conversationId, f.source.conversationId)
      assert.equal(await f.prisma.emailMessage.count({ where: { mailboxId: mailbox.id, direction: 'outbound' } }), 1)
      assert.equal(await f.prisma.queueJob.count({ where: { idempotencyKey: `agent-email:send:${row.id}` } }), 1)
      await assertExternalReplyDelivery(f.prisma, row)
      await assert.rejects(resolveHostedEmailSend(f.prisma, resumed.context, resumed.payload.actorContext,
        { ...requested, to: ['redirect@example.net'] }, 'forged'), /different email arguments/)
      await assert.rejects(resolveHostedEmailSend(f.prisma, f.context, f.payload.actorContext,
        { ...first.args }, 'model-forged-binding'))
    } finally { await f.cleanup(); restore() }
  })

runDatabaseTest('moving an approved source to Spam prevents queue/proof consumption and fences an already queued reply',
  async () => {
    const restore = mailEnvironment(), f = await externalEmailFixture(true)
    try {
      await parkExternalEmailDraft(f.executionDeps, f.payload, f.context, 'Private product proposal: review me.')
      const pending = await f.prisma.approvalRequest.findFirstOrThrow({ where: { runId: f.context.run.id } })
      const resumed = await approve(f, pending.id)
      await f.prisma.emailMessage.update({ where: { id: f.source.id }, data: { folder: 'spam' } })
      await assert.rejects(resumeExternalEmailReply(f.executionDeps, resumed.payload, resumed.context))
      assert.equal(await f.prisma.emailMessage.count({ where: { mailboxId: f.seed.mailbox.id, direction: 'outbound' } }), 0)
      const unconsumed = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: pending.id } })
      assert.equal(unconsumed.proofConsumedAt, null)
      await f.prisma.emailMessage.update({ where: { id: f.source.id }, data: { folder: 'inbox' } })
      assert.equal(await resumeExternalEmailReply(f.executionDeps, resumed.payload, resumed.context), true)
      const row = await f.prisma.emailMessage.findFirstOrThrow({
        where: { mailboxId: f.seed.mailbox.id, direction: 'outbound' } })
      await f.prisma.emailMessage.update({ where: { id: f.source.id }, data: { folder: 'spam' } })
      await assert.rejects(assertExternalReplyDelivery(f.prisma, row), /source changed|admission/)
    } finally { await f.cleanup(); restore() }
  })

runDatabaseTest('external proposal parks one owner-bound checkpoint and approved continuation sends its exact draft without inference',
  async () => {
    const restore = mailEnvironment(), f = await externalEmailFixture(true)
    try {
      const draft = 'Soukromý výsledek produktu. Please review before email.'
      await parkExternalEmailDraft(f.executionDeps, f.payload, f.context, draft)
      assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: f.context.run.id } })).status, 'waiting_approval')
      assert.equal(await f.prisma.runCheckpoint.count({ where: { runId: f.context.run.id } }), 1)
      const pending = await f.prisma.approvalRequest.findFirstOrThrow({ where: { runId: f.context.run.id } })
      assert.equal(pending.requiredApproverUserId, f.seed.user.id)
      const frozen = FrozenHostedEmailArgsSchema.parse((pending.resumeState as { args: unknown }).args)
      assert.equal(frozen.text, draft)
      assert.deepEqual(frozen.to, ['sender@example.com'])
      assert.equal(await f.prisma.emailMessage.count({ where: { mailboxId: f.seed.mailbox.id, direction: 'outbound' } }), 0)
      const resumed = await approve(f, pending.id)
      assert.equal(await resumeExternalEmailReply(f.executionDeps, resumed.payload, resumed.context), true)
      assert.equal(await resumeExternalEmailReply(f.executionDeps, resumed.payload, resumed.context), true)
      const row = await f.prisma.emailMessage.findFirstOrThrow({
        where: { mailboxId: f.seed.mailbox.id, direction: 'outbound' } })
      assert.equal(row.textBody, draft)
      assert.equal(row.approvalId, pending.id)
      await assertExternalReplyDelivery(f.prisma, row)
      await f.prisma.agentMailbox.update({ where: { id: f.seed.mailbox.id }, data: { canSend: false } })
      await assert.rejects(assertExternalReplyDelivery(f.prisma, row), /revoked/)
      await assert.rejects(resumeExternalEmailReply(f.executionDeps, resumed.payload, resumed.context), /revoked/)
    } finally { await f.cleanup(); restore() }
  })
