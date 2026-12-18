import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { drainPendingThreadMessages } from '@nessie/db'
import { mailAutomationSettings } from '@nessie/team-admin'
import { EMBEDDING_DIMENSIONS, RunExecuteJobPayloadSchema, TriggerEventDispatchJobPayloadSchema } from '@nessie/schemas'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import { prepareRunExecution } from '../../src/run/execute/run-setup.js'
import { admitRunSkills } from '../../src/run/execute/run-skill-admission.js'
import { createBuiltinToolExecutor } from '../../src/run/execute/builtin-runtime-context.js'
import { createWorkerHumanAuthority } from '../../src/run/human-authority.js'
import type { DeepWaterHandoffGuard } from '../../src/run/deepwater-handoff-guard.js'
import type { SeededRun, SeedScope, startMockPipeline } from '../../test-harness/pipeline.js'

/** Receives a real shared arrival and uses its dispatcher-created run and captured owner. */
export const prepareScheduledKnowledgeReview = async (
  pipeline: Awaited<ReturnType<typeof startMockPipeline>>, scope: SeedScope, ownerRun: SeededRun,
  privateChannelId: string,
) => {
  const { prisma } = pipeline
  await prisma.project.update({ where: { id: scope.projectId }, data: { teamId: scope.teamId } })
  await prisma.channel.update({ where: { id: scope.channelId }, data: { visibility: 'public' } })
  await prisma.agent.update({ where: { id: scope.agentId }, data: {
    teamId: scope.teamId, visibility: 'team', toolPolicy: { mailbox_read: true, kb_list: true, kb_search: true,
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
  const watch = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: scope.agentId, type: 'event' } })
  const privateThread = await prisma.thread.create({ data: { channelId: privateChannelId } })
  const privateMarkers = ['OLD_PRIVATE_HOME_HISTORY', 'OLD_PRIVATE_RESTRICTED_REPLY', 'PRIVATE_COMET_MEMORY']
  await prisma.message.create({ data: { threadId: privateThread.id, role: 'user', userId: scope.userId,
    content: privateMarkers[0]! } })
  await prisma.message.create({ data: { threadId: watch.targetThreadId, role: 'assistant', agentId: scope.agentId,
    content: privateMarkers[1]!, basisScopes: { create: {
      organizationId: scope.organizationId, scopeType: 'channel', scopeId: privateChannelId,
    } }, disclosureSources: { create: {
      organizationId: scope.organizationId, sourceChannelId: privateChannelId, sourceAuthorUserId: scope.userId,
    } } } })
  await prisma.message.create({ data: { threadId: watch.targetThreadId, role: 'user', userId: scope.userId,
    content: 'PUBLIC_PROJECT_HISTORY: Project decisions should use the published baseline.' } })
  const vector = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
  const thoughts = await Promise.all(['PUBLIC_PROJECT_MEMORY', privateMarkers[2]!].map((content, index) =>
    prisma.thought.create({ data: { content, contentHash: randomUUID(), ownerId: scope.agentId, ownerType: 'agent',
      organizationId: scope.organizationId, projectId: scope.projectId, teamId: scope.teamId,
      audienceId: index === 0 ? scope.projectId : scope.organizationId,
      audienceType: index === 0 ? 'project' : 'organization', visibility: index === 0 ? 'project' : 'organization',
      embeddingModel: 'test-embedding', dims: EMBEDDING_DIMENSIONS, importance: 0.9 } })))
  for (const thought of thoughts) await pipeline.pool.query('UPDATE thoughts SET embedding = $1::vector WHERE id = $2',
    [`[${vector.join(',')}]`, thought.id])
  await prisma.thoughtDisclosureSource.create({ data: { thoughtId: thoughts[1]!.id,
    organizationId: scope.organizationId, sourceChannelId: privateChannelId, sourceAuthorUserId: scope.userId } })
  const receiptId = randomUUID()
  await prisma.$transaction(tx => dispatchMailboxArrival(tx, {
    organizationId: scope.organizationId, accountId: mailbox.id, source: 'mailbox',
    userId: scope.userId, teamId: scope.teamId, receiptId,
    uidFrom: 41, uidUntil: 42, uidValidity: 9, folder: 'INBOX',
  }))
  const arrival = await prisma.queueJob.findFirstOrThrow({ where: {
    idempotencyKey: `private-mail-arrival:${mailbox.id}:${receiptId}:${scope.teamId}:${scope.userId}`,
  } })
  const event = TriggerEventDispatchJobPayloadSchema.parse(arrival.payload)
  await dispatchEventTriggers(prisma, event)
  await dispatchEventTriggers(prisma, event)
  if (await prisma.runThreadPendingMessage.count({ where: { threadId: watch.targetThreadId } })) {
    await prisma.run.update({ where: { id: ownerRun.runId }, data: { status: 'completed' } })
    assert(await drainPendingThreadMessages(prisma, { agentId: scope.agentId, threadId: watch.targetThreadId }))
  }
  const launched = await prisma.run.findFirstOrThrow({ where: { agentId: scope.agentId, triggerId: { not: null } } })
  assert.equal(await prisma.run.count({ where: { agentId: scope.agentId, triggerId: launched.triggerId } }), 1)
  const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
    payload: { path: ['runId'], equals: launched.id } } })
  const payload = RunExecuteJobPayloadSchema.parse(job.payload)
  await createWorkerHumanAuthority(pipeline.deps, payload.actorContext)()
  assert.equal(payload.interactive, false)
  assert.equal(payload.actorContext.actionContext.effectiveUserId, scope.userId)
  const context = await loadRunContext(prisma, payload)
  assert(context)
  assert.equal(context.channel.id, scope.channelId)
  assert.equal(context.channel.visibility, 'public')
  assert.equal(context.soleReaderUserId, null, 'a captured owner is not the sole audience of a public project')
  const trigger = await prisma.message.findUniqueOrThrow({ where: { id: payload.messageId } })
  let embeddingCalls = 0
  const modelClient = new Proxy(pipeline.deps.modelClient, { get: (target, property) => {
    if (property === 'embed') return async () => { embeddingCalls += 1; return vector }
    if (property === 'embeddingModel') return 'test-embedding'
    const value = Reflect.get(target, property, target)
    return typeof value === 'function' ? value.bind(target) : value
  } })
  const deps = { ...pipeline.deps, modelClient, searchConfig: { ...pipeline.deps.searchConfig, modelClient } }
  await admitRunSkills(prisma, context)
  const setup = await prepareRunExecution(deps, payload, context, {
    isHandoffTurn: false, deepWaterHandoffGuard: {} as DeepWaterHandoffGuard,
    prompt: trigger.content, messageWords: trigger.content,
    trigger: { id: trigger.id, rootMessageId: trigger.rootMessageId },
  })
  assert.equal(setup.liveRequester, false)
  assert.equal(context.mailAutomation, true, 'the actual durable email receipt classifies this run')
  assert(embeddingCalls > 0, 'actual automatic recall performed its deterministic embedding')
  const assembled = JSON.stringify(setup.initialMessages)
  assert(assembled.includes('PUBLIC_PROJECT_HISTORY'))
  assert(assembled.includes('PUBLIC_PROJECT_MEMORY'), 'clean recall proves this is not an unavailable-memory false pass')
  for (const marker of privateMarkers) assert(!assembled.includes(marker), `private context is withheld: ${marker}`)
  assert.equal(context.consumedSources.privateConversationSources().length, 0)
  const executor = createBuiltinToolExecutor({ deps, context, payload,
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
