import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { buildAuthorizedTransport, createPgSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import type { McpClientManager } from '@nessie/mcp-client'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing, readOriginalMcpExecution,
  currentTeamAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { resolveExecutionMcpCredential } from '../../src/run/mcp-execution-credential.js'
import { FatalToolExecutionError } from '../../src/run/tool-execution-errors.js'
import { runMcpTool } from '../../src/run/tool-mcp.js'
import { notificationWorkerFixture } from '../helpers/notification-worker-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const key = 'original-worker-mcp-fixture-only'

test('worker MCP consumers retain the genuine executable source and actual selected bytes',
  { timeout: 300_000 }, async (t) => {
    const f = await notificationWorkerFixture({ runQueueDeadlineMs: 120_000 })
    const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const store = createPgSecretStore(f.db, key), resolver = createPgSecretResolver(f.db, key)
    try {
      const seeded = await f.run(async () => {
        const project = await f.db.project.create({ data: { ...own, name: 'Original MCP consumer' } })
        const channel = await f.db.channel.create({ data: { ...own, projectId: project.id,
          label: 'Original MCP consumer', slug: `mcp-${randomUUID()}`, type: 'standard', visibility: 'public' } })
        const agent = await f.db.agent.create({ data: { ...own, name: 'Original MCP consumer',
          ownerUserId: f.author.userId, visibility: 'team' } })
        await f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id } })
        const thread = await f.db.thread.create({ data: { ...own, channelId: channel.id, title: 'Original MCP' } })
        const message = await f.db.message.create({ data: { ...own, threadId: thread.id,
          userId: f.author.userId, role: 'user', content: 'Use my actual connected account.' } })
        const run = await f.db.run.create({ data: { ...own, agentId: agent.id, threadId: thread.id,
          principalUserId: f.author.userId, status: 'running', executorToken: randomUUID() } })
        const task = await f.db.task.create({ data: {
          ...own, agentId: agent.id, projectId: project.id, runId: run.id,
        } })
        const entry = await f.db.mcpCatalogEntry.create({ data: { ...own, dataKind: 'TEAM_CATALOG_ENTRY',
          ownerUserId: f.author.userId, createdBy: f.author.userId, name: 'deep-water',
          label: 'Private same-name catalogue', description: 'Original controlled provider',
          protocol: 'http', authMethod: 'bearer', authConfig: { method: 'bearer' },
          visibility: 'private', status: 'published',
          defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
        const ref = await store.put({ accessToken: 'ORIGINAL-WORKER-CREDENTIAL-SENTINEL' })
        const instance = await f.db.mcpServerInstance.create({ data: { ...own,
          catalogEntryId: entry.id, scopeType: 'user', scopeId: f.author.userId,
          installedBy: f.author.userId, credentialRef: ref, lifecycleState: 'active' } })
        return { project, channel, agent, thread, message, run, task, entry, instance, ref }
      })
      const payload = RunExecuteJobPayloadSchema.strict().parse({
        actorContext: { actor: { actorType: 'user', actorId: f.author.userId },
          tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: seeded.project.id },
          actionContext: { requestId: randomUUID() } },
        agentId: seeded.agent.id, messageId: seeded.message.id, runId: seeded.run.id,
        taskId: seeded.task.id, threadId: seeded.thread.id,
      })
      const replaceBytes = () => f.run(() => f.db.mcpOAuthSecret.update({ where: { ref: seeded.ref }, data:
        encryptWithKeyRing(toEncryptionKeyRing(key), AT_REST_SECRET_PURPOSE.mcpOauth,
          JSON.stringify({ accessToken: 'REPLACEMENT-WORKER-CREDENTIAL-SENTINEL' })) }))

      await t.test('the actual private owner selects its original credential before provider dispatch', async () => {
        await f.runExecution(payload, async () => {
          const execution = await readOriginalMcpExecution()
          const selected = await resolveExecutionMcpCredential(f.prisma, execution, resolver,
            { ...seeded.instance, managedDeepWater: false })
          assert.ok(selected.use)
          assert.equal(selected.credentialRef, seeded.ref)
          assert.equal(selected.secret, 'ORIGINAL-WORKER-CREDENTIAL-SENTINEL')
          assert.ok(Object.isFrozen(selected))
        })
      })
      await t.test('a caller first-party flag and private reserved-name catalogue cannot read an app key', async () => {
        let secretReads = 0
        await f.runExecution(payload, async () => {
          const execution = await readOriginalMcpExecution()
          for (const instanceId of [seeded.instance.id, randomUUID()]) {
            await assert.rejects(resolveExecutionMcpCredential(f.prisma, execution,
              { resolve: async () => { secretReads += 1; return 'REFUSED-APP-KEY-SENTINEL' } },
              { id: instanceId, managedDeepWater: true, credentialRef: 'LEDGER_PROXY_TOKEN' }),
            FatalToolExecutionError)
          }
        })
        assert.equal(secretReads, 0)
      })
      await t.test('a slow private provider renews the same original job beyond its first signed admission', async () => {
        await f.runExecution(payload, async (jobId) => {
          const original = currentTeamAuthority()!
          const execution = await readOriginalMcpExecution()
          const selected = await resolveExecutionMcpCredential(f.prisma, execution, resolver,
            { ...seeded.instance, managedDeepWater: false })
          assert.ok(selected.use)
          const before = await f.fixture.queueJob.findUniqueOrThrow({ where: { id: jobId },
            select: { claimReceiptId: true, claimFence: true, attempt: true, lockedUntil: true } })
          let calls = 0, closes = 0
          const transport = buildAuthorizedTransport({
            catalogDefaultTransportConfig: seeded.entry.defaultTransportConfig,
            instanceTransportConfig: seeded.instance.transportConfig, authConfig: seeded.entry.authConfig,
            secret: selected.secret })
          const result = await runMcpTool({ transport, originalExecution: execution,
            originalCredentialUse: selected.use, toolName: 'fixture_original_call', args: {},
            managerFactory: () => ({ open: async () => {
              await delay(32_000)
              assert.ok(original.scope.expiresAt < Date.now())
              assert.equal(currentTeamAuthority(), original)
              return 'slow-original-private-provider'
            }, callTool: async () => {
              calls += 1
              return { content: [{ type: 'text', text: 'SLOW-ORIGINAL-PRIVATE-RESULT' }] }
            }, close: async (connection: string) => {
              assert.equal(connection, 'slow-original-private-provider'); closes += 1
            }, closeAll: async () => {},
            }) as unknown as McpClientManager })
          assert.deepEqual(result.content, [{ type: 'text', text: 'SLOW-ORIGINAL-PRIVATE-RESULT' }])
          assert.equal(calls, 1); assert.equal(closes, 1)
          const after = await f.fixture.queueJob.findUniqueOrThrow({ where: { id: jobId },
            select: { claimReceiptId: true, claimFence: true, attempt: true, lockedUntil: true } })
          assert.equal(after.claimReceiptId, before.claimReceiptId)
          assert.equal(after.claimFence, before.claimFence); assert.equal(after.attempt, before.attempt)
          assert.ok(after.lockedUntil! > before.lockedUntil!, 'The same genuine job lease must actually renew.')
        })
      })
      await t.test('selected bytes changed during a retained plaintext await never return', async () => {
        const reached = deferred(), release = deferred()
        const pending = f.runExecution(payload, async () => {
          const execution = await readOriginalMcpExecution()
          return resolveExecutionMcpCredential(f.prisma, execution, { resolve: async (ref) => {
            const bytes = await resolver.resolve(ref)
            reached.resolve(); await release.promise
            return bytes
          } }, { ...seeded.instance, managedDeepWater: false })
        })
        const refused = assert.rejects(pending, FatalToolExecutionError)
        try { await Promise.race([reached.promise, pending]); await replaceBytes() } finally { release.resolve() }
        await refused
      })
      for (const retirement of ['selected_bytes', 'original_receipt'] as const) {
        await t.test(`held provider close after ${retirement} retirement cannot return its result`, async () => {
          const reached = deferred(), release = deferred()
          let opens = 0, calls = 0, closes = 0, closeAll = 0, jobId = ''
          const pending = f.runExecution(payload, async (id) => {
            jobId = id
            const execution = await readOriginalMcpExecution()
            const selected = await resolveExecutionMcpCredential(f.prisma, execution, resolver,
              { ...seeded.instance, managedDeepWater: false })
            assert.ok(selected.use)
            const transport = buildAuthorizedTransport({
              catalogDefaultTransportConfig: seeded.entry.defaultTransportConfig,
              instanceTransportConfig: seeded.instance.transportConfig, authConfig: seeded.entry.authConfig,
              secret: selected.secret })
            return runMcpTool({ transport, originalExecution: execution, originalCredentialUse: selected.use,
              toolName: 'fixture_original_call', args: {}, managerFactory: () => ({
                open: async () => { opens += 1; return 'original-worker-connection' },
                callTool: async () => {
                  calls += 1
                  return { content: [{ type: 'text', text: 'REFUSED-LATE-WORKER-RESULT-SENTINEL' }] }
                },
                close: async (connection: string) => {
                  assert.equal(connection, 'original-worker-connection')
                  closes += 1; reached.resolve(); await release.promise
                }, closeAll: async () => { closeAll += 1 },
              }) as unknown as McpClientManager })
          })
          const refused = assert.rejects(pending)
          try {
            await Promise.race([reached.promise, pending])
            if (retirement === 'selected_bytes') await replaceBytes()
            else assert.equal((await f.offline.query(`UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
              WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`, [jobId, own.organizationId])).rowCount, 1)
          } finally { release.resolve() }
          await refused
          assert.equal(opens, 1); assert.equal(calls, 1); assert.equal(closes, 1); assert.equal(closeAll, 1)
        })
      }
    } finally {
      await f.fixture.toolRegistryEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpServerInstance.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.mcpCatalogEntry.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.task.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.run.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.message.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.thread.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.agentBinding.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.channelMember.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.channel.deleteMany({ where: { organizationId: own.organizationId } })
      await f.close()
    }
  })
