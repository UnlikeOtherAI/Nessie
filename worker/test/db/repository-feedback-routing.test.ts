import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { ticketWriterFence } from '@nessie/executor-manage'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, DevT3Error, projectMcpToolDescriptors,
  setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import type { RepositorySource } from '@nessie/schemas'
import { receiveRepositoryDelivery } from '../../../api/src/services/repository-intake.js'
import { reconcileRepositoryFeedback, repositoryFeedbackDependencies, sweepRepositoryFeedback } from '../../src/control/repository-feedback.js'
import { claimRepositoryFeedback } from '../../src/control/repository-feedback-scope.js'
import { launchGrant, readWriter } from '../../src/run/dev-ticket-writer.js'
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
      const writer = (await readWriter(db, link.id))!
      const host = feedbackHost(writer)
      let connected = true
      let busy = false
      let stopped = false
      let lost = false
      let latest = 'initial'
      const accepted = new Map<string, {
        threadId: string; runId: string; messageId: string; status: string; delivery: string
      }>()
      const attempts: string[] = []
      const notices: string[] = []
      const client = new DevT3Client(async (tool, args) => {
        assert.equal(args.threadId, remoteThread)
        if (tool === 't3_thread_read') return { isError: false, content: [], structuredContent: {
          thread: { threadId: remoteThread, projectId: 'demo', title: 'Writer', status: busy ? 'running' : 'completed',
            branch, worktreePath: '/fixture', latestRunId: latest, activeRunId: busy ? latest : null,
            archived: stopped, settled: false, pendingRequestCount: 0, runtimeMode: 'approval-required',
            providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString() },
          items: [], nextPosition: null, hasMore: false,
        } }
        assert.equal(tool, 't3_thread_send')
        assert.equal(args.mode, 'queue')
        assert.ok(!busy && !stopped)
        const key = String(args.clientRequestId)
        attempts.push(key)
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
      await sweepRepositoryFeedback(deps(), nextCheck())
      assert.equal(notices.length, 0)
      assert.equal(await db.run.count({ where: { ticketWorkId: work.id } }), 1)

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
      await sweep()
      assert.deepEqual(attempts, [attempts[0], attempts[0]])
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 1)
      assert.match(notices[0]!, /Automated feedback/)
      assert.ok(!notices[0]!.includes(injection))
      const wakeCount = (await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount
      assert.equal(wakeCount, 1)
      await sweep()
      assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, wakeCount)
      assert.equal(notices.length, 1)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
      host.state.comment = 'New feedback while awaiting a decision'
      await sweep()
      assert.equal(notices.length, 1)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
      stopped = true
      await sweep()
      assert.equal(notices.length, 1)
      stopped = false
      await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
      await sweep()
      assert.equal(notices.length, 1)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'active' } })
      await db.agentTrigger.update({ where: { id: repository.id }, data: {
        config: { repositorySource: { ...source, teamId: randomUUID() } },
      } })
      const readCount = host.calls.length
      await sweep()
      assert.equal(host.calls.length, readCount)
      await db.agentTrigger.update({ where: { id: repository.id }, data: { config: { repositorySource: source } } })
      host.beforeRead(async () => {
        await db.task.update({ where: { id: task.id }, data: { assignmentRevision: { increment: 1 } } })
      })
      await sweep()
      assert.equal(notices.length, 1)
      await db.devTicketWriter.update({ where: { id: writer.id }, data: { feedbackCheckedAt: null } })
      assert.equal((await claimRepositoryFeedback(db, new Date())).some(claim => claim.id === writer.id), false)
    })
}
