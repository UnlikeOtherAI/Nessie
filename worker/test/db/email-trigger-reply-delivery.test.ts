import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { configureEmailTrigger, emailTriggerReplyConsent, prepareEmailTriggerReplyDispatch } from '@nessie/team-admin'
import { parseInboundEmail } from '@nessie/agent-mail'
import { EMAIL_TRIGGER_REPLY_PURPOSE, parseChannelId, parseThreadId, RunExecuteJobPayloadSchema,
  TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { claimThreadRunOrPend, drainPendingThreadMessages, enqueueOrchestrateDecide } from '@nessie/db'
import { emailReplyFixture, EMAIL_REPLY_TEST_KEY } from '../../../packages/team-admin/test/email-trigger-reply-fixture.js'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import { prepareRunExecution } from '../../src/run/execute/run-setup.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { fileServiceFor } from '../../src/run/file-service.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { ExecutionDependencies, RunContext } from '../../src/run/execute/types.js'
import type { DeepWaterHandoffGuard } from '../../src/run/deepwater-handoff-guard.js'
import { withEmailReplyImap } from './email-trigger-imap-fixture.js'
import { withSmtp } from './clients-email-smtp-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('canonical setup and trusted IMAP delivery drain each approved arrival alone and dispatch SMTP once', async t => {
  const f = await emailReplyFixture(t)
  const oldStorage = process.env.NESSIE_STORAGE_LOCAL_PATH
  const oldOrigin = process.env.NESSIE_ADMIN_PUBLIC_URL
  const path = await mkdtemp(join(tmpdir(), 'nessie-trigger-rich-email-'))
  process.env.NESSIE_STORAGE_LOCAL_PATH = path
  process.env.NESSIE_ADMIN_PUBLIC_URL = 'https://work.example.test'
  t.after(async () => {
    if (oldStorage === undefined) delete process.env.NESSIE_STORAGE_LOCAL_PATH
    else process.env.NESSIE_STORAGE_LOCAL_PATH = oldStorage
    if (oldOrigin === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_ADMIN_PUBLIC_URL = oldOrigin
    await rm(path, { force: true, recursive: true })
  })
  // Remove only the empty fixture template: the production writer below creates the actual tested watch.
  await f.prisma.agentTrigger.delete({ where: { id: f.trigger.id } })
  const configured = await configureEmailTrigger({ prisma: f.prisma, encryptionKeyRing: EMAIL_REPLY_TEST_KEY },
    { organizationId: f.org.id, teamId: f.team.id, userId: f.owner.id, isManager: false }, f.actor, f.agent.id,
    { account: f.source.account, senderAccount: f.source.senderAccount, name: 'Exact updates',
      replyBehavior: 'automatic', instructions: f.config.prompt, targetChannelId: f.channel.id, targetThreadId: f.thread.id })
  assert.equal(configured.kind, 'trigger')
  if (configured.kind !== 'trigger') throw new Error('Expected a real event watch')
  const id = configured.trigger.id
  const pending = await emailTriggerReplyConsent(f.prisma, f.actor, id,
    { kind: 'request', input: { senderAccount: f.source.senderAccount, projectId: f.project.id } })
  await emailTriggerReplyConsent(f.prisma, f.actor, id,
    { kind: 'approve', consentId: pending.requests[0]!.id, duration: '10m' })
  const scope = { organizationId: f.org.id, teamId: f.team.id, projectId: f.project.id }
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4zxDwHwAFoAJPtrD2LgAAAABJRU5ErkJggg==',
    'base64')
  const { attachment } = await fileServiceFor(f.prisma).store({ ...scope, scope, mime: 'image/png',
    filename: 'plan.png', uploaderId: f.owner.id, body: Readable.from([png]),
    attribution: { actorType: 'user', actorId: f.owner.id, organizationId: f.org.id } })
  const space = await f.prisma.knowledgeSpace.create({ data: { ...scope, visibility: 'project',
    name: 'Project maps', createdBy: f.owner.id } })
  const addPage = async (title: string, kind: 'file' | 'document', content: { body?: string; attachmentId?: string }) => {
    const page = await f.prisma.knowledgePage.create({ data: { ...scope, title, kind, spaceId: space.id,
      visibility: 'project', createdBy: f.owner.id } })
    const published = await f.prisma.knowledgePageVersion.create({ data: { ...content, pageId: page.id,
      versionNumber: 1, authorId: f.owner.id, authorType: 'user' } })
    await f.prisma.knowledgePage.update({ where: { id: page.id },
      data: { status: 'published', publishedVersionId: published.id } })
    return page
  }
  await addPage('Mapa', 'file', { attachmentId: attachment.id })
  const guide = await addPage('Horaires', 'document', { body: 'Les horaires du projet.' })
  const token = Buffer.from(randomUUID().replaceAll('-', '').repeat(2), 'hex').toString('base64url')
  const busy = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id, status: 'running' } })
  await withEmailReplyImap(async imap => withSmtp(async (send, received) => {
    await f.prisma.$transaction(tx => dispatchMailboxArrival(tx, { organizationId: f.org.id,
      accountId: f.mailbox.id, userId: f.owner.id, teamId: null, source: 'mailbox', receiptId: randomUUID(),
      uidFrom: 10, uidUntil: 12, uidValidity: 7, folder: 'INBOX' }))
    const event = await f.prisma.queueJob.findFirstOrThrow({ where: { topic: 'trigger.event.dispatch',
      payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: f.org.id } } })
    await dispatchEventTriggers(f.prisma, TriggerEventDispatchJobPayloadSchema.parse(event.payload),
      { encryptionSecret: EMAIL_REPLY_TEST_KEY, readHeaders: imap.readHeaders })
    await dispatchEventTriggers(f.prisma, TriggerEventDispatchJobPayloadSchema.parse(event.payload),
      { encryptionSecret: EMAIL_REPLY_TEST_KEY, readHeaders: imap.readHeaders })
    assert.equal(await f.prisma.runThreadPendingMessage.count({ where: { threadId: f.thread.id } }), 2)
    const chat = await f.prisma.$transaction(async tx => {
      const message = await tx.message.create({ data: { threadId: f.thread.id, role: 'user', userId: f.owner.id,
        content: 'Keep this ordinary private conversation separate.' } })
      await enqueueOrchestrateDecide(tx, {
        actorContext: f.actor, messageId: message.id, content: message.content, role: message.role,
        threadId: parseThreadId(f.thread.id), channelId: parseChannelId(f.channel.id),
        channelAgents: [{ id: f.agent.id, name: f.agent.name, role: 'assistant', systemPrompt: null }],
      }, `orchestrate:${message.id}`)
      return message
    })
    assert.equal(await f.prisma.$transaction(tx => claimThreadRunOrPend(tx, { agentId: f.agent.id,
      threadId: f.thread.id, pending: { actorContext: f.actor, channelId: f.channel.id,
        interactive: true, messageId: chat.id } })), 'pended')
    let previous = busy.id
    const uids: number[] = []
    const guard = { suppressBuiltin: async () => false } as unknown as DeepWaterHandoffGuard
    for (let count = 0; count < 2; count++) {
      await f.prisma.run.update({ where: { id: previous }, data: { status: 'completed' } })
      const runId = await drainPendingThreadMessages(f.prisma, { agentId: f.agent.id, threadId: f.thread.id })
      assert.ok(runId)
      const run = await f.prisma.run.findUniqueOrThrow({ where: { id: runId } })
      assert.equal(run.principalUserId, null)
      assert.equal(run.triggerId, id)
      await f.prisma.run.update({ where: { id: runId }, data: { principalUserId: f.other.id } })
      await assert.rejects(prepareEmailTriggerReplyDispatch(f.prisma, { runId, agentId: f.agent.id,
        threadId: f.thread.id, organizationId: f.org.id, interactive: false }))
      await f.prisma.run.update({ where: { id: runId }, data: { principalUserId: null } })
      const job = await f.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:batch:${runId}` } })
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      assert.equal(payload.actorContext.actionContext.purpose, EMAIL_TRIGGER_REPLY_PURPOSE)
      assert.equal(payload.interactive, false)
      assert.deepEqual(payload.batchMessageIds, [run.triggerMessageId])
      const source = await prepareEmailTriggerReplyDispatch(f.prisma, { runId, agentId: f.agent.id,
        threadId: f.thread.id, organizationId: f.org.id, interactive: false })
      const uid = Number(source.payload['uidFrom'])
      assert.equal(source.payload['uidUntil'], uid + 1)
      uids.push(uid)
      const kickoff = await f.prisma.message.findUniqueOrThrow({ where: { id: payload.messageId } })
      const task = await f.prisma.task.findFirstOrThrow({ where: { runId } })
      const context: RunContext = { agent: { ...f.agent, agentKind: 'personal_assistant', effort: 'medium' },
        run, task, channel: { ...f.channel, teamId: f.team.id, visibility: 'private', owningTeamId: f.team.id },
        boundAgentIds: [], consumedSources: createConsumedSourceSink(), soleReaderUserId: f.owner.id }
      const forbid = () => { throw new Error('Unrelated private data or capabilities were queried') }
      const deps = { prisma: f.prisma, modelClient: { embed: forbid }, searchConfig: { pool: { query: forbid } },
        queueProvider: {}, realtimeTransport: {} } as unknown as ExecutionDependencies
      await createWorkerHumanAuthority(deps, payload.actorContext)()
      const setup = await prepareRunExecution(deps, payload, context, { deepWaterHandoffGuard: guard,
        isHandoffTurn: false, prompt: kickoff.content, messageWords: kickoff.content,
        trigger: { id: kickoff.id, rootMessageId: null } })
      assert.ok(!JSON.stringify(setup.initialMessages).includes(chat.content))
      const builtin = { prisma: f.prisma, agentId: f.agent.id, agentKind: 'personal_assistant',
        actorContext: payload.actorContext, channel: context.channel, runContext: context,
        consumedSources: context.consumedSources, atRestEncryptionKeyRing: EMAIL_REPLY_TEST_KEY,
        commsMailboxRead: imap.readMessage, commsMailboxSend: send,
        run: { id: runId, threadId: f.thread.id, interactive: false, originatingUserId: f.owner.id },
      } as BuiltinToolRuntimeContext
      const auth = { agentKind: context.agent.agentKind, parentAgentId: null, maySuspendForApproval: false,
        allowedToolIds: setup.allowedToolIds, resolvedBuiltinToolIds: setup.resolvedToolIds,
        toolPolicy: setup.toolPolicy, liveRequester: false }
      const denied = await authorizeToolExecution(f.prisma, payload.actorContext, context, 'mailbox_read',
        { uid: 9 }, randomUUID(), auth, { deepWaterHandoffGuard: guard })
      assert.equal(denied.decision, 'deny')
      const read = await dispatchMailTool('mailbox_read', { connectionId: f.mailbox.id, uid }, builtin, '')
      assert.equal(read?.success, true, JSON.stringify(read))
      const body = `Bonjour.\n\n![Mapa](/api/attachments/${attachment.id})\n\n[Horaires](/documents/${space.id}/${guide.id})`
      const args = { text: count === 0 ? body : `Project update ${uid}.`,
        message: { kind: 'mailbox', uid, uidValidity: 7, folder: 'INBOX' } }
      const admission = await authorizeToolExecution(f.prisma, payload.actorContext, context, 'email_trigger_reply',
        args, randomUUID(), auth, { deepWaterHandoffGuard: guard })
      assert.equal(admission.decision, 'allow', JSON.stringify(admission))
      if (count === 0) {
        const missing = await dispatchMailTool('email_trigger_reply', { ...args,
          text: `![Nedostupná mapa](/api/attachments/${randomUUID()})` }, builtin, '')
        assert.match(missing?.output ?? '', /Not sent.*Nedostupná mapa/u)
        const unshared = await dispatchMailTool('email_trigger_reply', args, builtin, '')
        assert.match(unshared?.output ?? '', /Not sent.*Horaires.*no active public link/u)
        await f.prisma.documentPublicLink.create({ data: { organizationId: f.org.id, teamId: f.team.id,
          pageId: guide.id, token, createdById: f.owner.id } })
      }
      for (let retry = 0; retry < 2; retry++) {
        const reply = await dispatchMailTool('email_trigger_reply', args, builtin, '')
        assert.equal(reply?.success, true, JSON.stringify(reply))
      }
      previous = runId
    }
    assert.deepEqual([...uids].sort((a, b) => a - b), [10, 11], 'both original messages survive exactly once')
    assert.equal(received.length, 2)
    for (let index = 0; index < 2; index++) {
      const reply = await parseInboundEmail(received[index]!)
      assert.deepEqual(reply.toAddresses, [f.correspondent.address])
      assert.equal(reply.fromAddress, f.mailbox.address)
      assert.equal(reply.inReplyTo, `original-${uids[index]}@example.test`)
      if (index === 0) {
        assert.ok(reply.htmlBody?.includes(token))
        assert.match(received[index]!, /Content-ID: <img-[a-f0-9-]+@nessie>/u)
      }
    }
    await f.prisma.run.update({ where: { id: previous }, data: { status: 'completed' } })
    const chatRunId = await drainPendingThreadMessages(f.prisma, { agentId: f.agent.id, threadId: f.thread.id })
    assert.ok(chatRunId)
    assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: chatRunId } })).triggerMessageId, chat.id)
    assert.equal(await f.prisma.runThreadPendingMessage.count({ where: { threadId: f.thread.id } }), 0)
  }))
})
