import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createFileService, getStorage } from '@nessie/runtime'
import { parseInboundEmail } from '@nessie/agent-mail'
import { updateAgentMailbox } from '@nessie/team-admin'
import { resolveHostedEmailSend, prepareHostedEmailApproval } from '../../src/run/execute/hosted-email-send.js'
import { createToolApprovalRequest } from '../../src/run/execute/tool-approval-requests.js'
import { queueHostedEmailSend } from '../../src/run/execute/queue-hosted-email-send.js'
import { loadAgentMailboxForRun } from '../../src/run/pa-tools/agent-email-context.js'
import { dispatchQueuedEmail, queueOutboundEmail } from '../../src/control/agent-email/outbound.js'
import { externalEmailFixture, mailEnvironment } from './agent-email-external-fixture.js'
import { runDatabaseTest } from './support.js'
import { barrier } from './agent-email-processing-fixture.js'

const fixture = async () => {
  const restore = mailEnvironment()
  const f = await externalEmailFixture()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-frozen-email-'))
  const files = createFileService({ prisma: f.prisma,
    storage: getStorage({ provider: 'filesystem', localPath: directory }), runtimeMode: 'local' })
  const attribution = { organizationId: f.seed.org.id, actorId: f.seed.user.id,
    actorType: 'user' as const, systemComponent: 'test.agent-email-attachments' }
  const bytes = Buffer.from('private reviewed attachment')
  const stored = await files.store({ organizationId: f.seed.org.id, uploaderId: f.seed.user.id,
    filename: 'review.txt', mime: 'text/plain', body: Readable.from(bytes),
    scope: { teamId: f.seed.team.id, projectId: f.seed.project.id }, attribution })
  const requested = { text: 'Approved reply', attachmentIds: [stored.attachment.id] }
  const mailbox = await loadAgentMailboxForRun(f.prisma, { agentId: f.seed.agent.id,
    organizationId: f.seed.org.id, teamId: f.seed.team.id, userId: f.seed.user.id })
  assert.ok(mailbox)
  const first = await resolveHostedEmailSend(f.prisma, f.context, f.payload.actorContext,
    requested, 'attachment-call', f.payload.messageId, files)
  const preparation = await prepareHostedEmailApproval(f.prisma, f.context, first)
  const approval = await createToolApprovalRequest(f.prisma, { actorContext: f.payload.actorContext,
    context: f.context, args: first.args, interactive: false, messageId: f.payload.messageId,
    toolCallId: 'attachment-call', toolName: 'email_send', requiredApproverUserId: f.seed.user.id,
    prepare: preparation.emailPreparation })
  const approved = await f.prisma.approvalRequest.update({ where: { id: approval.id }, data: {
    status: 'approved', resolverId: f.seed.user.id, resolvedAt: new Date(), continuationToken: 'attachment-proof',
  } })
  const run = await f.prisma.run.create({ data: { agentId: f.seed.agent.id, threadId: f.context.run.threadId,
    continuationOfRunId: f.context.run.id, status: 'running', triggerMessageId: f.payload.messageId } })
  const context = { ...f.context, run }
  const actor = { ...f.payload.actorContext, approval: { approvalId: approved.id,
    approvalProof: approved.continuationToken!, approverId: f.seed.user.id } }
  const capability = await resolveHostedEmailSend(f.prisma, context, actor,
    requested, 'continuation-call', f.payload.messageId, files)
  const input = { capability, mailbox, organizationId: f.seed.org.id, runId: run.id, files,
    attachmentContext: { prisma: f.prisma, actorContext: actor, channel: context.channel,
      consumedSources: context.consumedSources } }
  let sends = 0, raw = ''
  const transport = { ...mailbox.transport, sendRaw: async (message: { rawMessage: string }) => {
    sends++; raw = message.rawMessage; return { sesMessageId: 'frozen-attachment-send' }
  } }
  return { f, files, requested, capability, first, input, bytes,
    async replay() {
      const resumed = await resolveHostedEmailSend(f.prisma, context, actor, requested,
        'continuation-call', f.payload.messageId, files)
      return queueHostedEmailSend(f.prisma, { ...input, capability: resumed })
    },
    get sends() { return sends }, get raw() { return raw },
    dispatch: (id: string) => dispatchQueuedEmail({ prisma: f.prisma, files,
      config: mailbox.config, transport }, id),
    async cleanup() {
      for (const row of await f.prisma.attachment.findMany({ where: { organizationId: f.seed.org.id } })) {
        await files.delete(row.id, f.seed.org.id, attribution)
      }
      await f.cleanup(); restore(); await rm(directory, { recursive: true, force: true })
    } }
}

runDatabaseTest('reviewed hosted attachments retain their exact bytes, proof and once-only send across replay', async () => {
  const t = await fixture()
  try {
    assert.deepEqual(t.capability.args.attachmentIds, t.requested.attachmentIds)
    assert.equal(t.first.args.frozenEmailSend.attachments?.[0]?.filename, 'review.txt')
    const queued = await queueHostedEmailSend(t.f.prisma, t.input)
    assert.equal((await t.replay()).id, queued.id)
    await t.dispatch(queued.id); await t.dispatch(queued.id)
    assert.equal(t.sends, 1)
    const parsed = await parseInboundEmail(Buffer.from(t.raw))
    assert.deepEqual(parsed.attachments.map(file => file.content), [t.bytes])
    assert.equal((await t.f.prisma.approvalRequest.findUniqueOrThrow({
      where: { id: t.input.capability.approval!.id } })).proofConsumedAt instanceof Date, true)
  } finally { await t.cleanup() }
})

runDatabaseTest('changing the queued attachment manifest or revoking its email source reaches no provider', async () => {
  for (const change of ['manifest', 'spam'] as const) {
    const t = await fixture()
    try {
      const queued = await queueHostedEmailSend(t.f.prisma, t.input)
      if (change === 'manifest') {
        const row = await t.f.prisma.emailMessage.findUniqueOrThrow({ where: { id: queued.id } })
        const entries = row.outboundAttachments as Array<{ digest: string }>
        await t.f.prisma.emailMessage.update({ where: { id: queued.id }, data: {
          outboundAttachments: entries.map(entry => ({ ...entry, digest: '0'.repeat(64) })),
        } })
      } else await t.f.prisma.emailMessage.update({ where: { id: t.f.source.id }, data: { folder: 'spam' } })
      await t.dispatch(queued.id)
      assert.equal(t.sends, 0)
      assert.equal((await t.f.prisma.emailMessage.findUniqueOrThrow({
        where: { id: queued.id } })).deliveryState, 'cancelled')
    } finally { await t.cleanup() }
  }
})

runDatabaseTest('attachment selection cannot change while consuming the frozen approval', async () => {
  const t = await fixture()
  try {
    const actor = t.input.attachmentContext.actorContext
    const context = { ...t.f.context, run: await t.f.prisma.run.findUniqueOrThrow({ where: { id: t.input.runId } }) }
    await assert.rejects(resolveHostedEmailSend(t.f.prisma, context, actor,
      { ...t.requested, attachmentIds: [] }, 'changed-files', t.f.payload.messageId, t.files), /different email arguments/)
    assert.equal(t.sends, 0)
  } finally { await t.cleanup() }
})

runDatabaseTest('turning sending off and on cannot revive a send held in attachment preparation', async () => {
  const t = await fixture(), held = barrier()
  const sendKey = `held-preparation:${t.f.seed.mailbox.id}`
  try {
    const flaky = { ...t.files, store: async (input: Parameters<typeof t.files.store>[0]) => {
      held.enter(); await held.released; return t.files.store(input)
    } }
    const pending = queueOutboundEmail({ prisma: t.f.prisma, files: flaky,
      config: t.input.mailbox.config, transport: t.input.mailbox.transport }, {
      mailboxId: t.input.mailbox.id, organizationId: t.f.seed.org.id, sendKey,
      text: 'Held', to: ['recipient@example.test'], attachments: [{ id: t.requested.attachmentIds[0]!,
        filename: 'review.txt', mime: 'text/plain', bytes: t.bytes }],
    })
    const outcome = pending.then(() => null, error => error)
    await held.arrived
    const row = await t.f.prisma.emailMessage.findUniqueOrThrow({ where: { sendKey } })
    for (const canSend of [false, true]) await updateAgentMailbox(t.f.prisma, {
      mailboxId: t.input.mailbox.id, organizationId: t.f.seed.org.id, teamId: t.f.seed.team.id, canSend,
    })
    held.release(); await outcome
    assert.equal((await t.f.prisma.emailMessage.findUniqueOrThrow({ where: { id: row.id } })).deliveryState, 'cancelled')
    await t.dispatch(row.id); assert.equal(t.sends, 0)
  } finally { held.release(); await t.cleanup() }
})
