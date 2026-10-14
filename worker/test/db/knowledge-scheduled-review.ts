import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mailAutomationSettings } from '@nessie/team-admin'
import { RunExecuteJobPayloadSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { prepareRunExecution } from '../../src/run/execute/run-setup.js'
import { createBuiltinToolExecutor } from '../../src/run/execute/builtin-runtime-context.js'
import type { DeepWaterHandoffGuard } from '../../src/run/deepwater-handoff-guard.js'
import type { SeededRun, SeedScope, startMockPipeline } from '../../test-harness/pipeline.js'

/** Receives a real shared arrival and uses its dispatcher-created run and captured owner. */
export const prepareScheduledKnowledgeReview = async (
  pipeline: Awaited<ReturnType<typeof startMockPipeline>>, scope: SeedScope, ownerRun: SeededRun,
) => {
  const { prisma } = pipeline
  await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
  await prisma.channel.update({ where: { id: scope.channelId }, data: { visibility: 'public' } })
  await prisma.agent.update({ where: { id: scope.agentId }, data: {
    visibility: 'team', toolPolicy: { mailbox_read: true, kb_list: true, kb_search: true,
      kb_page_read: true, kb_draft_write: true, kb_publish_request: true },
  } })
  await prisma.agentBinding.create({ data: { agentId: scope.agentId, channelId: scope.channelId } })
  const mailbox = await prisma.mailboxConnection.create({ data: {
    organizationId: scope.organizationId, teamId: scope.teamId, ownerUserId: null,
    createdByUserId: scope.userId, label: 'Colleague decisions', address: 'decisions@example.test',
    username: 'decisions@example.test', imapHost: 'imap.example.test', imapPort: 993,
    smtpHost: 'smtp.example.test', smtpPort: 465, status: 'active',
  } })
  await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: mailbox.id,
    organizationId: scope.organizationId, agentId: scope.agentId, grantedByUserId: scope.userId } })
  await mailAutomationSettings({ prisma, encryptionKeyRing: 'synthetic-kb-arrival-key-not-a-secret' },
    { organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId, isManager: true },
    ownerRun.payload.actorContext, { id: mailbox.id, kind: 'mailbox' },
    { defaultAction: scope.agentId, folderActions: {} },
    async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }], async () => ({}),
    { agentId: scope.agentId, targetChannelId: scope.channelId, name: 'Project decisions received',
      prompt: 'Doplň rozhodnutí z kolegova mailu do našeho existujícího publikovaného dokumentu.',
      source: { version: 1, account: { id: mailbox.id, kind: 'mailbox' } } })
  const receiptId = randomUUID()
  await prisma.$transaction(tx => dispatchMailboxArrival(tx, {
    organizationId: scope.organizationId, accountId: mailbox.id, source: 'mailbox',
    userId: scope.userId, teamId: scope.teamId, receiptId,
    uidFrom: 41, uidUntil: 42, uidValidity: 9, folder: 'INBOX',
  }))
  const arrival = await prisma.queueJob.findFirstOrThrow({ where: {
    idempotencyKey: `private-mail-arrival:${mailbox.id}:${receiptId}:${scope.teamId}`,
  } })
  const event = TriggerEventDispatchJobPayloadSchema.parse(arrival.payload)
  await dispatchEventTriggers(prisma, event)
  await dispatchEventTriggers(prisma, event)
  const launched = await prisma.run.findFirstOrThrow({ where: { agentId: scope.agentId, triggerId: { not: null } } })
  assert.equal(await prisma.run.count({ where: { agentId: scope.agentId, triggerId: launched.triggerId } }), 1)
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: launched.id } } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  assert.equal(payload.interactive, false)
  assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
  const context = await loadRunContext(prisma, payload)
  assert(context)
  assert.equal(context.channel.id, scope.channelId)
  assert.equal(context.channel.visibility, 'public')
  assert.equal(context.soleReaderUserId, null, 'a captured owner is not the sole audience of a public project')
  const trigger = await prisma.message.findUniqueOrThrow({ where: { id: payload.messageId } })
  const setup = await prepareRunExecution(pipeline.deps, payload, context, {
    isHandoffTurn: false, deepWaterHandoffGuard: {} as DeepWaterHandoffGuard,
    prompt: trigger.content, trigger: { id: trigger.id, rootMessageId: trigger.rootMessageId },
  })
  assert.equal(setup.liveRequester, false)
  assert.equal(context.mailAutomation, true, 'the actual durable email receipt classifies this run')
  const executor = createBuiltinToolExecutor({ deps: pipeline.deps, context, payload,
    resolvedBuiltinToolIds: setup.resolvedToolIds })
  for (const name of ['kb_list', 'kb_search', 'kb_page_read', 'kb_draft_write', 'kb_publish_request']) {
    assert(setup.resolvedToolIds.has(name), `${name} is actually assembled for this shared review wake`)
  }
  const execute = (name: string, args: Record<string, unknown>) =>
    executor.execute(name, args, payload.actorContext, randomUUID())
  return { context, runId: launched.id, execute, invoke: async (name: string, args: Record<string, unknown>) => {
    const result = await execute(name, args)
    assert.equal(result.success, true, result.output)
    return result.output
  } }
}
