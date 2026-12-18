import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { parseInboundEmail } from '@nessie/agent-mail'
import { sealSecret, AT_REST_SECRET_PURPOSE } from '@nessie/comms-connect'
import { configureEmailTrigger, emailTriggerReplyConsent, ensurePersonalAssistantHome } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { prepareRunExecution } from '../../src/run/execute/run-setup.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import { admitRunSkills } from '../../src/run/execute/run-skill-admission.js'
import { dispatchKbTool } from '../../src/run/kb-tool-dispatch.js'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import type { DeepWaterHandoffGuard } from '../../src/run/deepwater-handoff-guard.js'
import type { SeededRun, SeedScope, startMockPipeline } from '../../test-harness/pipeline.js'
import { withEmailReplyImap } from './email-trigger-imap-fixture.js'
import { withSmtp } from './clients-email-smtp-fixture.js'

/** The PA consumes the very version just amended and published by the actual shared Scribe run. */
export const replyFromPublishedDecision = async (
  pipeline: Awaited<ReturnType<typeof startMockPipeline>>, scope: SeedScope, ownerRun: SeededRun,
  pageId: string, versionId: string,
): Promise<string> => {
  const { prisma } = pipeline
  const secret = 'synthetic-published-decision-reply-key'
  const agent = await prisma.agent.create({ data: { organizationId: scope.organizationId,
    name: 'Personal Assistant', agentKind: 'personal_assistant', systemManaged: true,
    delegationMode: 'act_as_requesting_user', surfacePolicy: 'dm_only' } })
  const home = await ensurePersonalAssistantHome(prisma, { organizationId: scope.organizationId,
    teamId: scope.teamId, agentId: agent.id, userId: scope.userId })
  const thread = await prisma.thread.create({ data: { channelId: home.channelId, agentId: agent.id,
    startedByUserId: scope.userId } })
  const accounts = await Promise.all(['business@example.test', 'allowed@example.test'].map(address =>
    prisma.mailboxConnection.create({ data: { organizationId: scope.organizationId,
      ownerUserId: scope.userId, createdByUserId: scope.userId, address, label: address, username: 'synthetic',
      imapHost: 'imap.example.test', imapPort: 993, imapSecurity: 'tls', smtpHost: 'smtp.example.test',
      smtpPort: 465, smtpSecurity: 'tls', status: 'active', credential: { create: {
        secretCiphertext: sealSecret(secret, 'synthetic-password', AT_REST_SECRET_PURPOSE.mailboxCredential),
      } } } })))
  const [mailbox, sender] = accounts
  assert(mailbox && sender)
  await prisma.mailboxConnectionAgentAccess.create({ data: { organizationId: scope.organizationId,
    connectionId: mailbox.id, agentId: agent.id, grantedByUserId: scope.userId } })
  const actor = ownerRun.payload.actorContext
  const configured = await configureEmailTrigger({ prisma, encryptionKeyRing: secret }, {
    organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId, isManager: true,
  }, actor, agent.id, { account: { kind: 'mailbox', id: mailbox.id },
    senderAccount: { kind: 'mailbox', id: sender.id }, name: 'Published project updates', replyBehavior: 'automatic',
    instructions: 'Use the published project decisions if a reply is needed.',
    targetChannelId: home.channelId, targetThreadId: thread.id })
  assert.equal(configured.kind, 'trigger')
  if (configured.kind !== 'trigger') throw new Error('Expected an owner email trigger')
  const request = await emailTriggerReplyConsent(prisma, actor, configured.trigger.id, { kind: 'request',
    input: { senderAccount: { kind: 'mailbox', id: sender.id }, projectId: scope.projectId } })
  const approval = { kind: 'approve' as const, consentId: request.requests[0]!.id, duration: '10m' as const }
  await assert.rejects(emailTriggerReplyConsent(prisma, actor, configured.trigger.id, approval),
    /not available to authorize/, 'the agent run cannot grant its own permission')
  const ownerReviewActor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: scope.userId },
    tenant: { organizationId: scope.organizationId, teamId: scope.teamId },
    actionContext: { requestId: randomUUID() },
  })
  await emailTriggerReplyConsent(prisma, ownerReviewActor, configured.trigger.id, approval)
  return withEmailReplyImap(async imap => withSmtp(async (send, received) => {
    const receiptId = randomUUID()
    await prisma.$transaction(tx => dispatchMailboxArrival(tx, { organizationId: scope.organizationId,
      accountId: mailbox.id, userId: scope.userId, teamId: null, source: 'mailbox', receiptId,
      uidFrom: 10, uidUntil: 11, uidValidity: 7, folder: 'INBOX' }))
    const event = await prisma.queueJob.findFirstOrThrow({ where: {
      idempotencyKey: `private-mail-arrival:${mailbox.id}:${receiptId}:${scope.teamId}`,
    } })
    await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse(event.payload),
      { encryptionSecret: secret, readHeaders: imap.readHeaders })
    const run = await prisma.run.findFirstOrThrow({ where: { agentId: agent.id, triggerId: configured.trigger.id } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['runId'], equals: run.id } } })
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    await createWorkerHumanAuthority(pipeline.deps, payload.actorContext)()
    const context = await loadRunContext(prisma, payload)
    assert(context)
    assert.equal(context.run.principalUserId, null)
    const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: payload.messageId } })
    await admitRunSkills(prisma, context)
    const setup = await prepareRunExecution(pipeline.deps, payload, context, {
      isHandoffTurn: false, deepWaterHandoffGuard: {} as DeepWaterHandoffGuard,
      prompt: kickoff.content, messageWords: kickoff.content,
      trigger: { id: kickoff.id, rootMessageId: kickoff.rootMessageId },
    })
    assert.equal(setup.liveRequester, false)
    assert.deepEqual([...setup.resolvedToolIds].sort(),
      ['email_trigger_reply', 'kb_list', 'kb_page_read', 'kb_search', 'mailbox_read'].sort())
    const builtin = { prisma, agentId: agent.id, agentKind: 'personal_assistant', actorContext: payload.actorContext,
      channel: context.channel, runContext: context, consumedSources: context.consumedSources,
      atRestEncryptionKeyRing: secret, commsMailboxRead: imap.readMessage, commsMailboxSend: send,
      run: { id: run.id, threadId: thread.id, interactive: false, originatingUserId: scope.userId },
    } as BuiltinToolRuntimeContext
    const read = await dispatchKbTool('kb_page_read', { pageId, versionId }, builtin, '')
    assert.equal(read?.success, true, JSON.stringify(read))
    assert.match(read?.output ?? '', /orbital launch moved to Friday/)
    assert(!JSON.stringify(read).includes('Secret comet'))
    const reply = await dispatchMailTool('email_trigger_reply', {
      text: 'Our orbital launch moved to Friday.', message: { kind: 'mailbox', uid: 10, uidValidity: 7, folder: 'INBOX' },
    }, builtin, '')
    assert.equal(reply?.success, true, JSON.stringify(reply))
    assert.equal(received.length, 1)
    const sent = await parseInboundEmail(received[0]!)
    assert.equal(sent.textBody, 'Our orbital launch moved to Friday.')
    assert.equal(sent.fromAddress, mailbox.address)
    assert.deepEqual(sent.toAddresses, [sender.address])
    assert.deepEqual(sent.ccAddresses, [])
    assert.equal(sent.inReplyTo, 'original-10@example.test')
    return run.id
  }))
}
