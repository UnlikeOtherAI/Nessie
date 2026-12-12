import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createFileService, getStorage } from '@nessie/runtime'
import { parseInboundEmail } from '@nessie/agent-mail'
import { signatureInlineContentId } from '@nessie/team-admin'
import { resolveHostedEmailSend, prepareHostedEmailApproval } from '../../src/run/execute/hosted-email-send.js'
import { createToolApprovalRequest } from '../../src/run/execute/tool-approval-requests.js'
import { queueHostedEmailSend } from '../../src/run/execute/queue-hosted-email-send.js'
import { loadAgentMailboxForRun } from '../../src/run/pa-tools/agent-email-context.js'
import { dispatchQueuedEmail } from '../../src/control/agent-email/outbound.js'
import { externalEmailFixture, mailEnvironment } from './agent-email-external-fixture.js'
import { runDatabaseTest } from './support.js'

/*
 * A small company-signature picture on a hosted agent send
 * (docs/standards/email-signatures.md): the frozen arguments carry the HTML
 * with `cid:` and the cid → attachment map, the queued row keeps that map in
 * its send context, and the delivered MIME carries the picture's bytes as an
 * inline part read from the attachment at dispatch.
 */

const PNG = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex')

const fixture = async (withBodyPicture = false) => {
  const restore = mailEnvironment()
  const f = await externalEmailFixture()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-signature-inline-'))
  const files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), runtimeMode: 'local' })
  const attribution = { organizationId: f.seed.org.id, actorId: f.seed.user.id,
    actorType: 'user' as const, systemComponent: 'test.signature-inline' }
  const logo = (await files.store({ organizationId: f.seed.org.id, uploaderId: f.seed.user.id,
    filename: 'logo.png', mime: 'image/png', body: Readable.from(PNG),
    scope: { teamId: f.seed.team.id, projectId: f.seed.project.id }, attribution })).attachment
  await f.prisma.operationReceipt.create({ data: {
    scopeKind: 'email_signature_template', scopeId: 'org', operationKey: f.seed.org.id,
    organizationId: f.seed.org.id,
    payload: { organizationId: f.seed.org.id, bodyMarkdown: `![Logo](/api/attachments/${logo.id})\n**{FULL_NAME}**`,
      applyToAll: true, design: null, fields: [] },
  } })
  await f.prisma.emailSignatureImage.create({ data: { organizationId: f.seed.org.id, attachmentId: logo.id } })
  await f.prisma.operationReceipt.create({ data: {
    scopeKind: 'mailbox_signature_setting', scopeId: 'agent', operationKey: f.seed.mailbox.id,
    organizationId: f.seed.org.id,
    payload: { organizationId: f.seed.org.id, mailboxKind: 'agent', mailboxId: f.seed.mailbox.id,
      enabled: true, agentIdentity: 'agent', contactUserId: null, agentSubtitle: null, updatedById: null },
  } })

  let bodyPicture: { sourceId: string; renditionId: string } | undefined
  if (withBodyPicture) {
    const put = (actorId: string) => files.store({ organizationId: f.seed.org.id, uploaderId: null,
      filename: 'body.png', mime: 'image/png', body: Readable.from([PNG]), scope: { teamId: f.seed.team.id },
      attribution: { organizationId: f.seed.org.id, actorId, actorType: 'agent' } })
    const { attachment: source } = await put(f.seed.agent.id)
    const { attachment: rendition } = await put(f.seed.agent.id)
    await f.prisma.emailBodyImage.create({ data: { organizationId: f.seed.org.id, sourceAttachmentId: source.id,
      renditionAttachmentId: rendition.id, mime: rendition.mime, sizeBytes: Number(rendition.sizeBytes),
      width: 1, height: 1, variant: 'plain' } })
    bodyPicture = { sourceId: source.id, renditionId: rendition.id }
  }
  const requested = { text: bodyPicture
    ? `Approved reply

![Picture](/api/attachments/${bodyPicture.sourceId})` : 'Approved reply' }
  const mailbox = await loadAgentMailboxForRun(f.prisma, { agentId: f.seed.agent.id,
    organizationId: f.seed.org.id, teamId: f.seed.team.id, userId: f.seed.user.id })
  assert.ok(mailbox)
  const first = await resolveHostedEmailSend(f.prisma, f.context, f.payload.actorContext,
    requested, 'signature-call', f.payload.messageId, files)
  const preparation = await prepareHostedEmailApproval(f.prisma, f.context, first)
  const approval = await createToolApprovalRequest(f.prisma, { actorContext: f.payload.actorContext,
    context: f.context, args: first.args, interactive: false, messageId: f.payload.messageId,
    toolCallId: 'signature-call', toolName: 'email_send', requiredApproverUserId: f.seed.user.id,
    prepare: preparation.emailPreparation })
  const approved = await f.prisma.approvalRequest.update({ where: { id: approval.id }, data: {
    status: 'approved', resolverId: f.seed.user.id, resolvedAt: new Date(), continuationToken: 'signature-proof',
  } })
  const run = await f.prisma.run.create({ data: { agentId: f.seed.agent.id, threadId: f.context.run.threadId,
    continuationOfRunId: f.context.run.id, status: 'running', triggerMessageId: f.payload.messageId } })
  const context = { ...f.context, run }
  const actor = { ...f.payload.actorContext, approval: { approvalId: approved.id,
    approvalProof: approved.continuationToken!, approverId: f.seed.user.id } }
  const capability = await resolveHostedEmailSend(f.prisma, context, actor,
    requested, 'continuation-call', f.payload.messageId, files)
  const input = { capability, mailbox, organizationId: f.seed.org.id, runId: run.id, files }
  let sends = 0, raw = ''
  const transport = { ...mailbox.transport, sendRaw: async (message: { rawMessage: string }) => {
    sends++; raw = message.rawMessage; return { sesMessageId: 'signature-inline-send' }
  } }
  return { f, logo, first, capability, input, bodyPicture,
    deleteSource: (id: string) => files.delete(id, f.seed.org.id, attribution),
    async replay() {
      const resumed = await resolveHostedEmailSend(f.prisma, context, actor, requested,
        'continuation-call', f.payload.messageId, files)
      return queueHostedEmailSend(f.prisma, { ...input, capability: resumed })
    },
    get sends() { return sends }, get raw() { return raw },
    dispatch: (id: string) => dispatchQueuedEmail({ prisma: f.prisma, files, config: mailbox.config, transport }, id),
    async cleanup() {
      await f.prisma.emailBodyImage.deleteMany({ where: { organizationId: f.seed.org.id } })
      await f.prisma.operationReceipt.deleteMany({ where: { scopeKind: 'email_signature_template', scopeId: 'org', operationKey: f.seed.org.id } })
      await f.prisma.operationReceipt.deleteMany({ where: { scopeKind: 'mailbox_signature_setting', operationKey: f.seed.mailbox.id } })
      for (const row of await f.prisma.attachment.findMany({ where: { organizationId: f.seed.org.id } })) {
        await files.delete(row.id, f.seed.org.id, attribution)
      }
      await f.cleanup(); restore(); await rm(directory, { recursive: true, force: true })
    } }
}

runDatabaseTest('a small signature picture is frozen as a cid map and delivered as an inline part', async () => {
  const t = await fixture()
  try {
    const cid = signatureInlineContentId(t.logo.id)
    const expected = [{ cid, attachmentId: t.logo.id, mime: 'image/png', sizeBytes: PNG.length }]
    assert.deepEqual(t.first.args.inlineImages, expected)
    assert.match(t.first.args.html ?? '', new RegExp(`<img src="cid:${cid}"`))
    assert.doesNotMatch(t.first.args.html ?? '', /\/api\/email-signature\/images\//)
    assert.deepEqual(t.capability.args.inlineImages, expected)

    const queued = await queueHostedEmailSend(t.f.prisma, t.input)
    const row = await t.f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
    assert.deepEqual((row.sendContext as { signatureInlineImages?: unknown }).signatureInlineImages, expected)
    assert.equal(row.htmlBody, t.first.args.html)
    // An exact replay adopts the same row.
    assert.equal((await t.replay()).id, queued.id)

    await t.dispatch(queued.id); await t.dispatch(queued.id)
    assert.equal(t.sends, 1)
    assert.match(t.raw, /Content-Type: multipart\/related; type="multipart\/alternative"/)
    assert.match(t.raw, new RegExp(`Content-ID: <${cid}>`))
    const parsed = await parseInboundEmail(Buffer.from(t.raw))
    assert.equal(parsed.attachments.length, 1)
    assert.equal(parsed.attachments[0]?.inline, true)
    assert.equal(parsed.attachments[0]?.contentId, cid)
    assert.deepEqual(parsed.attachments[0]?.content, PNG)
  } finally { await t.cleanup() }
})

runDatabaseTest('a queued cid map that no longer matches its approval reaches no provider', async () => {
  const t = await fixture()
  try {
    const queued = await queueHostedEmailSend(t.f.prisma, t.input)
    const row = await t.f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
    const sendContext = row.sendContext as { signatureInlineImages: Array<Record<string, unknown>> }
    await t.f.prisma.emailMessage.update({ where: { id: queued.id }, data: { sendContext: { ...sendContext,
      signatureInlineImages: sendContext.signatureInlineImages.map((image) => ({ ...image, sizeBytes: 1 })) } } })
    await t.dispatch(queued.id)
    assert.equal(t.sends, 0)
    assert.equal((await t.f.prisma.emailMessage.findUniqueOrThrow({
      where: { id: queued.id } })).deliveryState, 'cancelled')
  } finally { await t.cleanup() }
})

runDatabaseTest('a hosted body picture survives queue replay and source deletion and reaches MIME as img-', async () => {
  const t = await fixture(true)
  try {
    assert.ok(t.bodyPicture)
    const cid = `img-${t.bodyPicture.renditionId}@nessie`
    const bodyPart = t.first.args.inlineImages?.find((image) => image.cid === cid)
    assert.equal(bodyPart?.attachmentId, t.bodyPicture.renditionId)
    const queued = await queueHostedEmailSend(t.f.prisma, t.input)
    const row = await t.f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
    assert.deepEqual((row.sendContext as { signatureInlineImages?: unknown }).signatureInlineImages,
      t.first.args.inlineImages)
    assert.equal((await t.replay()).id, queued.id)
    assert.equal(await t.deleteSource(t.bodyPicture.sourceId), true)
    const retained = await t.f.prisma.emailBodyImage.findFirstOrThrow({
      where: { renditionAttachmentId: t.bodyPicture.renditionId },
    })
    assert.equal(retained.sourceAttachmentId, null)
    await t.dispatch(queued.id)
    assert.equal(t.sends, 1)
    const parsed = await parseInboundEmail(Buffer.from(t.raw))
    assert.deepEqual(parsed.attachments.find((part) => part.contentId === cid)?.content, PNG)
  } finally { await t.cleanup() }
})
