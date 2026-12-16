import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { ticketWriterFence } from '@nessie/executor-manage'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, DevT3Error, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import type { RepositorySource } from '@nessie/schemas'
import { receiveRepositoryDelivery } from '../../../api/src/services/repository-intake.js'
import { lockFeedbackAdmission, reconcileRepositoryFeedback, repositoryFeedbackDependencies, sweepRepositoryFeedback } from '../../src/control/repository-feedback.js'
import { claimRepositoryFeedback, expireRepositoryHints, readFeedbackScope } from '../../src/control/repository-feedback-scope.js'
import { lockTicketDeliveryTrigger } from '../../src/control/ticket-wake-lock.js'
import { lockTicketForWork } from '@nessie/team-admin'
import { launchGrant, readWriter } from '../../src/run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { digest } from '../../src/run/dev-ticket-workspace.js'
import { fixtureRoute } from './dev-ticket-writer.js'
import { feedbackHost, HEAD, injection } from './repository-feedback-host-fixture.js'
import { newTask, seedTicketWork } from './ticket-work-fixture.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { captureScheduledLaunchOrigin } from '@nessie/team-admin'

for (const provider of ['github', 'forgejo'] as const) {
  test(`${provider} recovers dropped and duplicated feedback for the same writer without granting authority`,
    { skip: !process.env.DATABASE_URL }, async t => {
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
      let connected = true
      let busy = false
      let stopped = false
      let lost = false
      let refused = false
      let beforeAccept: (() => Promise<void>) | undefined
      const interruptions: string[] = []
      let latest = 'initial'
      const accepted = new Map<string, {
        threadId: string; runId: string; messageId: string; status: string; delivery: string
      }>()
      const attempts: string[] = []
      const notices: string[] = []
      const client = new DevT3Client(async (tool, args) => {
        assert.equal(args.threadId, remoteThread)
        if (tool === 't3_thread_read') {
          const max = Number(args.maxCharsPerItem)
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
          return { isError: false, content: [], structuredContent: {
            thread: { threadId: remoteThread, projectId: 'demo', title: 'Writer', status: busy ? 'running' : 'completed',
              branch, worktreePath: '/fixture', latestRunId: latest, activeRunId: busy ? latest : null,
              archived: stopped, settled: false, pendingRequestCount: 0, runtimeMode: 'approval-required',
              providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString() },
            items, nextPosition: hasMore ? items.at(-1)?.position : null, hasMore,
            recentRuns: [...accepted.values()].map(receipt => ({ ...receipt, startedAt: new Date().toISOString(),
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
        assert.ok(!busy && !stopped)
        const key = String(args.clientRequestId)
        attempts.push(key)
        if (refused) {
          refused = false
          return { isError: true, content: [], structuredContent: {
            code: 'thread_not_sendable', message: 'The thread cannot accept the message.' } }
        }
        const hook = beforeAccept
        beforeAccept = undefined
        await hook?.()
        let receipt = accepted.get(key)
        if (!receipt) {
          notices.push(String(args.message))
          latest = 'feedback-' + notices.length
          receipt = { threadId: remoteThread, runId: latest, messageId: latest, status: 'completed', delivery: 'started' }
          accepted.set(key, receipt)
        }
        if (lost) { lost = false; throw new Error('Lost receipt after accept') }
        return { isError: false, structuredContent: receipt, content: [] }
      }, async () => {})
      const deps = () => ({ ...repositoryFeedbackDependencies({ prisma: db, encryptionKeyRing: 'dev-fixture',
        humanAuthorityAdmission: localFixtureAdmission(db), abortSignal: new AbortController().signal }),
        routes: () => async () => [route],
        host: async () => host.request, connect: async () => {
          if (!connected) throw new Error('Writer disconnected')
          return { client, credentialDigest: 'fixture', installerUserId: seed.editorId }
        } })
      const from = Date.now()
      let elapsed = 0
      const nextCheck = () => new Date(from + (elapsed += 11 * 60_000))
      const sweep = async () => {
        const claims = await claimRepositoryFeedback(db, nextCheck())
        for (const claim of claims) {
          assert.equal(claim.id, writer.id)
          try { await reconcileRepositoryFeedback(deps(), claim) }
          catch (error) {
            if (!connected && error instanceof Error && error.message === 'Writer disconnected') continue
            if (accepted.size && error instanceof DevT3Error && error.state === 'unreachable') continue
            throw error
          }
        }
      }
      const send = async (delivery: string, repo: number, key = signingKey, number = 12) => {
        const body = {
          repository: { id: repo }, issue: { number, pull_request: {} }, comment: { id: 90, body: injection },
        }
        const raw = Buffer.from(JSON.stringify(body))
        const mac = createHmac('sha256', key).update(raw).digest('hex')
        const signature = provider === 'github' ? 'x-hub-signature-256' : 'x-forgejo-signature'
        return receiveRepositoryDelivery(db, repository.id, source, signingKey, {
          [signature]: provider === 'github' ? 'sha256=' + mac : mac,
          [`x-${provider}-delivery`]: delivery, [`x-${provider}-event`]: 'issue_comment',
        }, raw, body, repository.launchRevision)
      }
      const acceptedRows = () => db.agentTriggerDelivery.findMany({ where: { triggerId: repository.id,
        source: provider + ':issue_comment' } })
      assert.deepEqual(await send('wrong-key', 987, 'invalid'), { error: 401 })
      assert.deepEqual(await send('wrong-repo', 32), { error: 403 })
      assert.equal((await acceptedRows()).length, 0)
      const claimNow = new Date(from)
      const claims = await Promise.all([claimRepositoryFeedback(db, claimNow), claimRepositoryFeedback(db, claimNow)])
      assert.equal(claims.flat().filter(claim => claim.id === writer.id).length, 1)
      if (provider === 'github') {
        const claim = claims.flat().find(claim => claim.id === writer.id)!
        const scope = await readFeedbackScope(db, claim, deps().routes(db))
        assert.ok(scope)
        let contender: Promise<unknown> | undefined
        await db.$transaction(async wake => {
          const [{ pid: owner }] = await wake.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
          await lockTicketDeliveryTrigger(wake, claim.workTriggerId!)
          let register!: (pid: number) => void
          const ready = new Promise<number>(resolve => { register = resolve })
          contender = db.$transaction(async feedback => {
            const [{ pid }] = await feedback.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
            register(pid)
            await lockFeedbackAdmission(feedback, claim, scope)
          })
          // Wait for the real lock wait, so the old task-before-trigger order
          // creates a PostgreSQL deadlock when the wake takes the task lock.
          const pid = await ready
          let blocked = false
          for (let attempts = 0; attempts < 100 && !blocked; attempts++) {
            const [{ blockers }] = await wake.$queryRaw<{ blockers: number[] }[]>`SELECT pg_blocking_pids(${pid}::int) AS blockers`
            blocked = blockers.includes(owner)
            if (!blocked) await delay(10)
          }
          assert.ok(blocked)
          await lockTicketForWork(wake, task.id)
        }).finally(async () => { await contender })
      }
      await sweepRepositoryFeedback(deps(), nextCheck())
      assert.equal(notices.length, 0)
      assert.equal(await db.run.count({ where: { ticketWorkId: work.id } }), 1)

      host.state.retryAfter = '3600'
      await sweep()
      host.state.retryAfter = null
      const backedOff = await claimRepositoryFeedback(db, nextCheck())
      assert.ok(!backedOff.some(claim => claim.id === writer.id))
      elapsed += 60 * 60_000

      const duplicate = await Promise.all([send('valid', 987), send('valid', 987)])
      assert.deepEqual(duplicate.map(result => 'existing' in result && result.existing).sort(), [false, true])
      assert.equal((await acceptedRows()).length, 1)
      assert.ok(!JSON.stringify(await acceptedRows()).includes(injection))
      connected = false
      Object.assign(host.state, { comment: injection, review: 'Bot report', inline: true, check: 'failure' })
      await sweep()
      assert.equal((await acceptedRows())[0]?.status, 'delivered')
      assert.equal(notices.length, 0)
      host.state.partial = true
      await sweep()
      host.state.partial = false
      assert.equal(notices.length, 0)
      // No webhook for the edit. A new worker dependency set keeps the same durable observation.
      host.state.comment = 'Edited request. ' + injection
      connected = true
      busy = true
      await sweep()
      assert.equal(notices.length, 0)
      busy = false
      lost = true
      await sweep()
      assert.equal(notices.length, 1)
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 0)
      host.state.comment = 'A second edit while the old response is uncertain'
      const stale = await db.agentTriggerDelivery.create({ data: { triggerId: repository.id,
        launchRevision: repository.launchRevision, source: 'repository-feedback', subjectKey: writer.id,
        status: 'pending', payload: { kind: 'repositoryFeedback', status: 'waiting', number: 12 } } })
      const rotated = await db.agentTrigger.update({
        where: { id: repository.id }, data: { signingSecret: randomUUID() },
      })
      assert.notEqual(rotated.launchRevision, repository.launchRevision)
      await expireRepositoryHints(db, new Date())
      assert.equal((await db.agentTriggerDelivery.findUniqueOrThrow({ where: { id: stale.id } })).status, 'skipped')
      await sweep()
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 1)
      assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
      assert.equal(notices.length, 1)
      await sweep()
      assert.equal(notices.length, 2)
      assert.equal(new Set(attempts).size, 2)
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 2)
      assert.match(notices[0]!, provider === 'github' ? /Automated feedback/ : /unattributed discussion/)
      assert.ok(!notices[0]!.includes(injection))
      const wakeCount = (await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount
      assert.equal(wakeCount, 2)
      await sweep()
      assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, wakeCount)
      assert.equal(notices.length, 2)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
      host.state.comment = 'New feedback while awaiting a decision'
      await sweep()
      assert.equal(notices.length, 2)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
      stopped = true
      await sweep()
      assert.equal(notices.length, 2)
      stopped = false
      await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
      await sweep()
      assert.equal(notices.length, 2)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'active' } })
      await db.agentTrigger.update({ where: { id: repository.id }, data: {
        config: { repositorySource: { ...source, teamId: randomUUID() } },
      } })
      const readCount = host.calls.length
      await sweep()
      assert.equal(host.calls.length, readCount)
      await db.agentTrigger.update({ where: { id: repository.id }, data: { config: { repositorySource: source } } })
      // A definitive refusal releases the local reservation and a newer edit
      // can still be delivered under this assignment.
      refused = true
      await sweep()
      assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
      assert.equal(notices.length, 2)
      host.state.comment = 'New message after a definitive refusal'
      host.beforeRead(async () => {
        await db.task.update({ where: { id: task.id }, data: { assignmentRevision: { increment: 1 } } })
      })
      await sweep()
      assert.equal(notices.length, 2)
      await db.devTicketWriter.update({ where: { id: writer.id }, data: { feedbackCheckedAt: null } })
      assert.equal((await claimRepositoryFeedback(db, new Date())).some(claim => claim.id === writer.id), false)

      // Revoke the current assignment while the admitted remote call is in flight.
      await db.task.update({ where: { id: task.id }, data: { assignmentRevision: writer.assignmentRevision } })
      beforeAccept = async () => {
        await db.task.update({ where: { id: task.id }, data: { assignmentRevision: { increment: 1 } } })
        if (provider === 'forgejo') {
          await db.devTicketWriter.update({ where: { id: writer.id }, data: {
            withdrawnAt: new Date(), releasedAt: new Date(), pendingTurn: null, pendingDigest: null,
          } })
        }
      }
      await sweep()
      assert.equal(notices.length, 3)
      assert.deepEqual(interruptions, [attempts.at(-1) + '/withdrawn/feedback-3'])
      const withdrawn = await readWriter(db, writer.id)
      assert.ok(withdrawn?.withdrawnAt)
      if (provider === 'github') assert.equal(withdrawn?.lastRunId, 'feedback-3')
      const acceptedAfterRevocation = await db.devTicketTurn.findFirst({ where: { writerId: writer.id, runId: 'feedback-3' } })
      assert.ok(acceptedAfterRevocation)
      assert.equal(withdrawn?.pendingTurn, null)

      // A distinct history still follows this retired PR to its own closure.
      // It must not enqueue a new T3 turn or read the retired PR again.
      await db.devTicketWriter.update({ where: { id: writer.id }, data: { releasedAt: new Date() } })
      const lastPublished = provider === 'github' ? { ...writer, prNumber: 14 } : writer
      if (lastPublished.prNumber === 14) {
        await db.agentTriggerDelivery.create({ data: { triggerId: repository.id,
          launchRevision: rotated.launchRevision, source: 'repository-feedback', subjectKey: randomUUID(),
          status: 'delivered', payload: { kind: 'repositoryFeedback', status: 'observed', number: 14, state: 'merged' } } })
      }
      await db.agentTicketWork.update({ where: { id: work.id }, data: { triggerId: null,
        lastPrState: lastPublished.prNumber === 14 ? 'MERGED' : 'OPEN', pullRequestUrl: writerPullRequestUrl(lastPublished) } })
      host.state.pull.state = 'closed'
      if (provider === 'forgejo') host.state.pull.head.ref = 'refs/pull/12/head'
      await sweep()
      const terminal = await db.agentTriggerDelivery.findFirst({ where: { triggerId: repository.id,
        subjectKey: writer.id, payload: { path: ['state'], equals: 'closed' } } })
      assert.ok(terminal)
      const projected = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
      assert.equal(projected.lastPrState, lastPublished.prNumber === 14 ? 'MERGED' : 'CLOSED')
      assert.equal(projected.pullRequestUrl, writerPullRequestUrl(lastPublished))
      const terminalCalls = host.calls.length
      await sweep()
      assert.equal(host.calls.length, terminalCalls)
      assert.equal(notices.length, 3)
    })
}
