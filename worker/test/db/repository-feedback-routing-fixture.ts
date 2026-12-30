import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ticketWriterFence } from '@nessie/executor-manage'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, DevT3Error, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import type { RepositorySource } from '@nessie/schemas'
import { receiveRepositoryDelivery } from '../../../api/src/services/repository-intake.js'
import { reconcileRepositoryFeedback, repositoryFeedbackDependencies } from '../../src/control/repository-feedback.js'
import { claimRepositoryFeedback } from '../../src/control/repository-feedback-scope.js'
import { launchGrant, readWriter } from '../../src/run/dev-ticket-writer.js'
import { digest } from '../../src/run/dev-ticket-workspace.js'
import { fixtureRoute } from './dev-ticket-writer.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { feedbackHost, HEAD, injection } from './repository-feedback-host-fixture.js'
import { newTask, seedTicketWork } from './ticket-work-fixture.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { captureScheduledLaunchOrigin } from '@nessie/team-admin'

export async function feedbackRoutingFixture(t: TestContext, provider: 'github' | 'forgejo') {
  const db = new PrismaClient()
  const seed = await seedTicketWork(db)
  let createdCatalog = false
  t.after(async () => {
    await seed.cleanup()
    if (createdCatalog) await db.mcpCatalogEntry.delete({ where: { id: DEV_T3_CATALOG_ID } })
    await db.$disconnect()
  })
  const { organizationId, teamId, projectId, agentId, channelId, triggerId } = seed
  const task = await newTask(db, seed)
  await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: agentId, status: 'in_progress' } })
  const proof = await newTask(db, seed)
  const thread = await db.thread.create({ data: { channelId, agentId } })
  const original = captureScheduledLaunchOrigin({ actorContext: seed.actorContext, ledgerSigningConfigured: false })
  assert.equal(original.kind, 'captured')
  if (original.kind !== 'captured') throw new Error('Original ticket approval did not resolve')
  const work = await db.agentTicketWork.create({ data: { organizationId, agentId, projectId,
    taskId: task.id, threadId: thread.id, status: 'active', triggerId, ownerOrigin: original.launchOrigin } })
  const run = await db.run.create({ data: { agentId, threadId: thread.id, status: 'completed',
    ticketWorkId: work.id, triggerId } })
  const catalog = await db.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID,
    name: 'nessie-t3-code', label: 'T3 Code', description: 'Ticket threads', protocol: 'http', authMethod: 'oauth2',
    createdBy: seed.editorId, defaultTransportConfig: {} } })
  createdCatalog = catalog.count === 1
  const instance = await db.mcpServerInstance.create({ data: { organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
    scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId, lifecycleState: 'active' } })
  const machine = await db.executor.create({ data: { organizationId, pairingTeamId: teamId,
    pairingOwnerUserId: seed.editorId, label: 'Writer', scopeKind: 'organization', status: 'online',
    lastSeenAt: new Date(), devKind: 'team', profiles: ['workspace_sandbox'], devSettings: { maxSessions: 8 } } })
  const env = await db.devEnvironment.create({ data: { organizationId, teamId, instanceId: instance.id,
    machineId: machine.id } })
  await bindFixtureDevHost(db, env.id, machine.id)
  await db.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance, descriptors: [DEV_T3_GRANT],
    classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
  const entry = await db.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
  await setAgentToolPolicyForRegistryEntry(db, { actorUserId: seed.editorId, actorTeamId: teamId,
    agentId, organizationId, toolRegistryEntryId: entry.id, enabled: true })
  const route = fixtureRoute(seed, env.id, machine.id)
  route.repository = { ...route.repository, provider, host: provider === 'github' ? 'github.com' : 'forge.example' }
  const remoteThread = randomUUID()
  const link = await db.devThreadLink.create({ data: { organizationId, teamId, projectId, taskId: task.id,
    environmentId: env.id, remoteProjectId: 'demo', requestKey: randomUUID(), requestDigest: 'fixture',
    credentialDigest: 'fixture', agentId, runId: run.id, role: 'implementer', title: 'Writer',
    threadId: remoteThread, state: 'idle' } })
  const generation = randomUUID()
  const { host: hostname, repository: slug, repositoryId, base } = route.repository
  const source: RepositorySource = { provider, host: hostname, repository: slug, repositoryId, base,
    projectId, teamId, ticketId: proof.id, pr: 7,
    actor: route.repository.publisher, head: HEAD, generation, callbackId: generation, proofCallbackId: generation,
    proofGeneration: generation, hookId: '1', proofHookId: '1', proof: 'test', subscribed: ['comments'],
    observed: ['comments'], readable: ['comments'], testing: false }
  const signingKey = randomUUID()
  const repository = await db.agentTrigger.create({ data: {
    agentId, targetChannelId: channelId, scopeProjectId: projectId,
    config: { repositorySource: source }, type: 'webhook', enabled: true, status: 'active', signingSecret: signingKey,
    managedSourceKey: 'repository:' + randomUUID() } })
  const fence = await ticketWriterFence(db, work.id)
  assert.ok(fence)
  const branch = `nessie/${task.id}/${work.id}`
  await db.devTicketWriter.create({ data: { ...fence, id: link.id, requestKey: link.requestKey, source: 't3',
    machineId: machine.id, branch, worktree: '/fixture', sessionId: remoteThread, lastRunId: 'initial',
    prNumber: 12, prHead: HEAD, intent: { environmentId: env.id, t3ProjectId: 'demo', instanceId: instance.id,
      policy: digest(route), grant: await launchGrant(db, fence, instance.id), repository: route.repository,
      provider: 'codex', choice: { model: 'fixture' } } } })
  // Imported feedback can predate the replacement writer while belonging
  // to the same work. A late SPA reload is not an assignment boundary.
  const createdAt = new Date(Date.now() + 60_000)
  const originalWriter = randomUUID()
  const activeWriter = await db.devTicketWriter.findUniqueOrThrow({ where: { id: link.id } })
  await db.devTicketWriter.create({ data: { ...fence, id: originalWriter, requestKey: randomUUID(), source: 't3',
    machineId: machine.id, branch, sessionId: 'former-writer', prNumber: 12, prHead: HEAD,
    intent: activeWriter.intent!, releasedAt: new Date() } })
  await db.devTicketWriter.update({ where: { id: link.id }, data: { createdAt,
    intent: { ...(activeWriter.intent as object), transfer: { marker: originalWriter, from: originalWriter,
      head: HEAD, number: 12 } } } })
  const writer = (await readWriter(db, link.id))!
  const host = feedbackHost(writer)
  const transport = {
    moved: false, connected: true, busy: false, stopped: false, settled: false, readOnly: false, snoozed: false, questions: 0,
    status: 'completed', loss: null as 'accepted' | 'before' | null, textLimit: Number.POSITIVE_INFINITY,
    refused: false, queued: false, beforeAccept: undefined as (() => Promise<void>) | undefined,
    afterRead: undefined as (() => Promise<void>) | undefined,
    watch: undefined as { pendingBackgroundTasks: unknown[]; openPullRequestCount: number
      pullRequests: unknown[]; blockedOnThreadWait?: boolean } | undefined,
    recentRuns: undefined as unknown[] | undefined,
    latestRunId: undefined as string | undefined,
  }
  const interruptions: string[] = []
  let latest = 'initial'
  const accepted = new Map<string, {
    threadId: string; runId: string; messageId: string; status: string; delivery: string
  }>()
  const attempts: string[] = []
  const notices: string[] = []
  const makeClient = () => new DevT3Client(async (tool, args) => {
    assert.equal(args.threadId, remoteThread)
    if (tool === 't3_thread_organize') {
      assert.equal(args.action, 'settle')
      transport.settled = true
      return { isError: false, content: [], structuredContent: { sequence: 1 } }
    }
    if (tool === 't3_thread_read') {
      const max = Math.min(Number(args.maxCharsPerItem), transport.textLimit)
      const limit = Number(args.limit)
      const after = Number(args.afterPosition ?? 0)
      const timeline = [...Array.from({ length: 125 }, (_, index) => ({
        id: 'earlier-' + index, text: 'Prior thread activity that can be truncated',
      })), ...[...accepted.values()].map((receipt, index) => ({ id: receipt.messageId, text: notices[index]! }))]
      const items = timeline.slice(after, after + limit).map((entry, index) => ({
        itemId: entry.id, messageId: entry.id, runId: entry.id, position: after + index + 1,
        type: 'user_message', title: null, text: entry.text.slice(0, max), textTruncated: entry.text.length > max,
        updatedAt: new Date().toISOString(), sourceThreadId: remoteThread, visibility: 'local', status: 'completed',
      }))
      const hasMore = after + limit < timeline.length
      const readHook = transport.afterRead
      transport.afterRead = undefined
      await readHook?.()
      return { isError: false, content: [], structuredContent: {
        thread: { threadId: remoteThread, projectId: 'demo', title: 'Writer', status: transport.busy ? 'running' : transport.status,
          branch, worktreePath: '/fixture', latestRunId: transport.latestRunId ?? latest, activeRunId: transport.busy ? latest : null,
          ...(transport.moved ? { movedTo: { threadId: 'other-thread', environmentId: 'other-env' } } : {}),
          archived: transport.stopped, settled: transport.settled, pendingRequestCount: transport.questions,
          ...(transport.readOnly ? { readOnly: true } : {}), snoozed: transport.snoozed, runtimeMode: 'approval-required',
          providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString(), ...transport.watch },
        items, nextPosition: hasMore ? items.at(-1)?.position : null, hasMore,
        recentRuns: transport.recentRuns ?? [...accepted.values()].map(receipt => ({ ...receipt, startedAt: new Date().toISOString(),
          providerInstanceId: 'codex', model: 'fixture' })),
      } }
    }
    if (tool === 't3_thread_interrupt') {
      interruptions.push(String(args.clientRequestId))
      return { isError: false, structuredContent: { threadId: remoteThread, runId: latest,
        status: 'interrupt_requested' }, content: [] }
    }
    assert.equal(tool, 't3_thread_send')
    assert.equal(args.mode, 'queue')
    assert.ok(!transport.busy && !transport.stopped && !transport.snoozed && !transport.readOnly)
    const key = String(args.clientRequestId)
    attempts.push(key)
    if (transport.refused) {
      transport.refused = false
      return { isError: true, content: [], structuredContent: {
        code: 'thread_not_sendable', message: 'The thread cannot accept the message.' } }
    }
    if (transport.loss === 'before') { transport.loss = null; throw new Error('Request never reached T3') }
    const hook = transport.beforeAccept
    transport.beforeAccept = undefined
    await hook?.()
    let receipt = accepted.get(key)
    if (!receipt) {
      notices.push(String(args.message))
      latest = 'feedback-' + notices.length
      receipt = { threadId: remoteThread, runId: latest, messageId: latest,
        status: transport.queued ? 'queued' : 'completed', delivery: transport.queued ? 'queued' : 'started' }
      accepted.set(key, receipt)
    }
    if (transport.loss === 'accepted') { transport.loss = null; throw new Error('Lost receipt after accept') }
    return { isError: false, structuredContent: receipt, content: [] }
  }, async () => {})
  const deps = (database = db) => ({ ...repositoryFeedbackDependencies({ prisma: database, encryptionKeyRing: 'dev-fixture',
    humanAuthorityAdmission: localFixtureAdmission(database), abortSignal: new AbortController().signal }),
    routes: () => async () => [route],
    host: async () => host.request, connect: async () => {
      if (!transport.connected) throw new Error('Writer disconnected')
      return { client: makeClient(), credentialDigest: 'fixture', installerUserId: seed.editorId }
    } })
  const from = Date.now()
  let elapsed = 0
  const nextCheck = () => new Date(from + (elapsed += 11 * 60_000))
  const sweep = async (database = db) => {
    const claims = await claimRepositoryFeedback(database, nextCheck())
    for (const claim of claims) {
      assert.equal(claim.id, writer.id)
      try { await reconcileRepositoryFeedback(deps(database), claim) }
      catch (error) {
        if (!transport.connected && error instanceof Error && error.message === 'Writer disconnected') continue
        if (error instanceof DevT3Error && error.state === 'unreachable') continue
        throw error
      }
    }
  }
  const callback = async (event: string, delivery: string, body: object, key = signingKey) => {
    const raw = Buffer.from(JSON.stringify(body))
    const mac = createHmac('sha256', key).update(raw).digest('hex')
    const signature = provider === 'github' ? 'x-hub-signature-256' : 'x-forgejo-signature'
    return receiveRepositoryDelivery(db, repository.id, source, signingKey, {
      [signature]: provider === 'github' ? 'sha256=' + mac : mac,
      [`x-${provider}-delivery`]: delivery, [`x-${provider}-event`]: event,
    }, raw, body, repository.launchRevision)
  }
  const send = (delivery: string, repo: number, key = signingKey, number = 12) =>
    callback('issue_comment', delivery, {
      repository: { id: repo }, issue: { number, pull_request: {} }, comment: { id: 90, body: injection },
    }, key)
  const sendReview = (delivery: string, id: number) => callback('pull_request_review', delivery, {
    repository: { id: Number(repositoryId) }, pull_request: { number: 12 }, review: { id, body: injection },
  })
  const acceptedRows = () => db.agentTriggerDelivery.findMany({ where: { triggerId: repository.id,
    source: provider + ':issue_comment' } })
  const advance = (ms: number) => { elapsed += ms }
  return { db, seed, task, work, machine, env, route, repository, source, writer, host, link, makeClient,
    transport, notices, attempts, interruptions, sweep, deps, nextCheck, advance, from, send, sendReview, acceptedRows }
}
