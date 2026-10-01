import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { fingerprintMcpToolDescriptor } from '@nessie/mcp-manage'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { readOriginalMcpExecution } from '@nessie/runtime'
import type { McpClientManager } from '@nessie/mcp-client'
import { buildMcpToolset } from '../../src/run/mcp-toolset.js'
import { loadFreshRegistryRow, mcpRegistryRowSelect } from '../../src/run/mcp-registry-row.js'
import { FatalToolExecutionError } from '../../src/run/tool-execution-errors.js'
import { dispatchTool } from '../../src/run/tool-dispatch.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { notificationWorkerFixture } from '../helpers/notification-worker-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('a prepared worker tool retains its current exact grant and descriptor through provider completion',
  { timeout: 600_000 }, async (t) => {
    const f = await notificationWorkerFixture({ runQueueDeadlineMs: 120_000 })
    const client = f.prisma
    const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const toolName = 'original_prepared_fixture'
    const inputSchema = { type: 'object', properties: {} }
    const fingerprint = fingerprintMcpToolDescriptor({ annotations: {}, name: toolName,
      description: 'Original granted operation', inputSchema, outputSchema: null })
    try {
      const seeded = await f.run(async () => {
        const project = await f.db.project.create({ data: { ...own, name: 'Original prepared tool' } })
        const channel = await f.db.channel.create({ data: { ...own, projectId: project.id,
          label: 'Original prepared tool', slug: `prepared-${randomUUID()}`, type: 'standard', visibility: 'public' } })
        const agent = await f.db.agent.create({ data: { ...own, name: 'Original prepared tool',
          ownerUserId: f.author.userId, visibility: 'team' } })
        await f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id } })
        const thread = await f.db.thread.create({ data: { ...own, channelId: channel.id, title: 'Original prepared tool' } })
        const message = await f.db.message.create({ data: { ...own, threadId: thread.id,
          userId: f.author.userId, role: 'user', content: 'Use the granted operation.' } })
        const run = await f.db.run.create({ data: { ...own, agentId: agent.id, threadId: thread.id,
          executorToken: randomUUID(), status: 'running', principalUserId: f.author.userId } })
        const task = await f.db.task.create({ data: { ...own, agentId: agent.id,
          projectId: project.id, runId: run.id } })
        const entry = await f.db.mcpCatalogEntry.create({ data: { ...own, dataKind: 'TEAM_CATALOG_ENTRY',
          ownerUserId: f.author.userId, createdBy: f.author.userId, name: `prepared-${randomUUID()}`,
          label: 'Original operation', description: 'Controlled provider', protocol: 'http', authMethod: 'none',
          authConfig: { method: 'none' }, visibility: 'private', status: 'published',
          defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
        const instance = await f.db.mcpServerInstance.create({ data: { ...own, catalogEntryId: entry.id,
          scopeType: 'team', scopeId: own.teamId, installedBy: f.author.userId, lifecycleState: 'active' } })
        const row = await f.db.toolRegistryEntry.create({ data: { ...own, dataKind: 'TEAM_TOOL',
          scopeKey: `mcp:${own.organizationId}:team:${own.teamId}`, toolId: `mcp:${instance.id}:${toolName}`,
          label: toolName, description: 'Original granted operation', overview: 'Original granted operation',
          inputSchema, metadata: { requiresExplicitGrant: true, mcpToolDescriptorAnnotations: {} },
          handlerKind: 'mcp', source: 'mcp_remote', transport: 'mcp', status: 'active', mcpInstanceId: instance.id,
          transportConfig: { transport: 'mcp', serverId: instance.id, toolName } } })
        const grant = await f.db.toolGrant.create({ data: { ...own, toolId: row.id, agentId: agent.id,
          state: 'allowed', source: 'agent_override', config: { descriptorFingerprint: fingerprint } } })
        return { project, channel, agent, thread, message, run, task, row, grant, instance }
      })
      const actorContext = AuthorizedActionContextSchema.parse({
        actor: { actorType: 'user', actorId: f.author.userId },
        tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: seeded.project.id },
        actionContext: { requestId: randomUUID() },
      })
      const payload = RunExecuteJobPayloadSchema.strict().parse({ actorContext,
        agentId: seeded.agent.id, runId: seeded.run.id, taskId: seeded.task.id,
        threadId: seeded.thread.id, messageId: seeded.message.id })
      const runtimeContext = { agentId: seeded.agent.id, agentKind: 'shared' as const, channelId: seeded.channel.id }
      const attribution = { organizationId: own.organizationId, teamId: own.teamId, userId: f.author.userId,
        actorId: f.author.userId, actorType: 'user' as const, agentId: seeded.agent.id, channelId: seeded.channel.id,
        runId: seeded.run.id, projectId: seeded.project.id, threadId: seeded.thread.id, taskId: seeded.task.id }
      const run = <T>(body: () => Promise<T>) => f.runExecution(payload, body)
      const usageCount = () => f.fixture.connectorUsageEvent.count({ where: {
        organizationId: own.organizationId, connectorId: seeded.instance.id, runId: seeded.run.id,
      } })
      const restore = () => f.run(async () => {
        await f.db.toolGrant.update({ where: { id: seeded.grant.id }, data: { state: 'allowed' } })
        await f.db.toolRegistryEntry.update({ where: { id: seeded.row.id }, data: { inputSchema } })
        await f.db.agent.update({ where: { id: seeded.agent.id }, data: { toolPolicy: {} } })
        await f.db.mcpServerInstance.update({ where: { id: seeded.instance.id }, data: { lifecycleState: 'active' } })
      })
      await t.test('a genuine current grant allows the original provider result', async () => run(async () => {
        let calls = 0
        const sink = createConsumedSourceSink()
        const toolset = await buildMcpToolset(client, own.organizationId, null,
          actorContext, runtimeContext, attribution,
          { consumedSources: sink, dispatchMcpTool: async () => {
            calls += 1; return { output: 'ORIGINAL-GRANTED-RESULT', success: true, raw: null }
          } })
        assert.equal(toolset.entries.length, 1)
        const result = await toolset.dispatch(toolset.entries[0]!.exposedName, {})
        assert.equal(result.output, 'ORIGINAL-GRANTED-RESULT'); assert.equal(result.success, true)
        assert.equal(calls, 1)
        assert.deepEqual(sink.list(), [{ scopeType: 'team', scopeId: own.teamId }])
        assert.equal(await usageCount(), 1)
      }))
      await t.test('an unrelated agent cannot become the original prepared row authorizer', async () => run(async () => {
        const execution = await readOriginalMcpExecution()
        const unrelatedAgent = randomUUID()
        await assert.rejects(loadFreshRegistryRow(f.prisma, { organizationId: own.organizationId, actorContext,
          runtimeContext: { ...runtimeContext, agentId: unrelatedAgent },
          select: mcpRegistryRowSelect(unrelatedAgent), execution }, {
          registryEntryId: seeded.row.id, tool: toolName, fingerprint,
        }), TeamScopeError)
      }))
      await t.test('a role-only grant never replaces this original agent current descriptor grant', async () => {
        const roleGrant = await f.run(async () => {
          await f.db.toolGrant.update({ where: { id: seeded.grant.id }, data: { state: 'denied' } })
          return f.db.toolGrant.create({ data: { ...own, toolId: seeded.row.id, roleId: randomUUID(),
            state: 'allowed', source: 'agent_override', config: { descriptorFingerprint: fingerprint } } })
        })
        let secretReads = 0, calls = 0
        try {
          await run(async () => {
            const toolset = await buildMcpToolset(client, own.organizationId, null,
              actorContext, runtimeContext, attribution, {
                secretResolver: { resolve: async () => { secretReads += 1; return 'REFUSED-ROLE-SECRET' } },
                dispatchMcpTool: async () => { calls += 1; return { output: 'REFUSED-ROLE-RESULT', raw: null, success: true } },
              })
            assert.deepEqual(toolset.entries, [])
          })
          assert.equal(secretReads, 0); assert.equal(calls, 0)
        } finally {
          await f.run(() => f.db.toolGrant.delete({ where: { id: roleGrant.id } }))
          await restore()
        }
      })
      await t.test('revocation before dispatch prevents a provider effect', async () => {
        const prepared = deferred(), release = deferred()
        let calls = 0
        const pending = run(async () => {
          const toolset = await buildMcpToolset(client, own.organizationId, null,
            actorContext, runtimeContext, attribution, { dispatchMcpTool: async () => {
              calls += 1; return { output: 'REFUSED-PROVIDER-RESULT', success: true, raw: null }
            } })
          assert.equal(toolset.entries.length, 1)
          prepared.resolve(); await release.promise
          return toolset.dispatch(toolset.entries[0]!.exposedName, {})
        })
        try {
          await Promise.race([prepared.promise, pending])
          await f.run(() => f.db.toolGrant.update({ where: { id: seeded.grant.id }, data: { state: 'denied' } }))
        } finally { release.resolve() }
        try {
          assert.equal((await pending).success, false)
          assert.equal(calls, 0)
        } finally { await restore() }
      })
      for (const retirement of ['grant', 'agent_policy', 'descriptor', 'instance'] as const) {
        await t.test(`held ${retirement} retirement prevents a late result and disclosure`, async () => {
          const reached = deferred(), release = deferred()
          const sink = createConsumedSourceSink(), before = await usageCount()
          let calls = 0
          const pending = run(async () => {
            const toolset = await buildMcpToolset(client, own.organizationId, null,
              actorContext, runtimeContext, attribution, { consumedSources: sink, dispatchMcpTool: async () => {
                calls += 1; reached.resolve(); await release.promise
                return { output: 'REFUSED-RETIRED-PREPARED-RESULT', success: true, raw: null }
              } })
            assert.equal(toolset.entries.length, 1)
            return toolset.dispatch(toolset.entries[0]!.exposedName, {})
          })
          const refused = assert.rejects(pending, FatalToolExecutionError)
          void refused.catch(() => {})
          try {
            await Promise.race([reached.promise, pending.then(() => {
              throw new Error('The actual provider was not reached before retirement.')
            })])
            await f.run(async () => {
              if (retirement === 'grant') await f.db.toolGrant.update({ where: { id: seeded.grant.id },
                data: { state: 'denied' } })
              if (retirement === 'agent_policy') await f.db.agent.update({ where: { id: seeded.agent.id },
                data: { toolPolicy: { [seeded.row.id]: false } } })
              if (retirement === 'descriptor') await f.db.toolRegistryEntry.update({ where: { id: seeded.row.id },
                data: { inputSchema: { type: 'object', properties: { changed: { type: 'boolean' } } } } })
              if (retirement === 'instance') await f.db.mcpServerInstance.update({ where: { id: seeded.instance.id },
                data: { lifecycleState: 'paused' } })
            })
          } finally { release.resolve() }
          try {
            await refused; assert.equal(calls, 1)
            assert.equal(sink.size(), 0)
            assert.equal(await usageCount(), before)
          } finally { await restore() }
        })
      }
      for (const retirement of ['none', 'grant', 'instance', 'original_source'] as const) {
        await t.test(`the actual provider continuation retains the original ${retirement} admission`, async () => {
          const reached = deferred(), release = deferred(), sink = createConsumedSourceSink()
          const before = await usageCount()
          let opens = 0, calls = 0, closes = 0, closedAll = 0
          const pending = run(async () => {
            const toolset = await buildMcpToolset(client, own.organizationId, null,
              actorContext, runtimeContext, attribution, { consumedSources: sink,
                dispatchMcpTool: (input) => dispatchTool({ ...input, mcpManagerFactory: () => ({
                  open: async () => {
                    opens += 1; reached.resolve(); await release.promise
                    return 'original-prepared-provider-connection'
                  },
                  callTool: async () => {
                    calls += 1
                    return { content: [{ type: 'text', text: 'ORIGINAL-PROVIDER-CONTINUATION-RESULT' }] }
                  },
                  close: async (connection: string) => {
                    assert.equal(connection, 'original-prepared-provider-connection'); closes += 1
                  }, closeAll: async () => { closedAll += 1 },
                }) as unknown as McpClientManager }) })
            assert.equal(toolset.entries.length, 1)
            return toolset.dispatch(toolset.entries[0]!.exposedName, {})
          })
          const completed = retirement === 'none' ? pending : retirement === 'original_source'
            ? assert.rejects(pending)
            : assert.rejects(pending, (error: unknown) =>
              error instanceof FatalToolExecutionError && error.message === 'ORIGINAL_MCP_TOOL_ADMISSION_RETIRED')
          void completed.catch(() => {})
          try {
            await Promise.race([reached.promise, pending.then((result) => {
              throw new Error(`The original provider connection was not reached: ${result.output}`)
            })])
            if (retirement === 'none' || retirement === 'original_source') await delay(32_000)
            if (retirement === 'grant') await f.run(() => f.db.toolGrant.update({
              where: { id: seeded.grant.id }, data: { state: 'denied' },
            }))
            if (retirement === 'instance') await f.run(() => f.db.mcpServerInstance.update({
              where: { id: seeded.instance.id }, data: { lifecycleState: 'paused' },
            }))
            if (retirement === 'original_source') await f.fixture.authSession.update({
              where: { id: f.author.sid }, data: { revokedAt: new Date() },
            })
          } finally { release.resolve() }
          try {
            const result = await completed
            if (retirement === 'none') {
              assert.ok(result?.success); assert.match(result.output, /ORIGINAL-PROVIDER-CONTINUATION-RESULT/)
              assert.equal(calls, 1)
              assert.deepEqual(sink.list(), [{ scopeType: 'team', scopeId: own.teamId }])
              assert.equal(await usageCount(), before + 1)
            } else {
              assert.equal(calls, 0); assert.equal(sink.size(), 0); assert.equal(await usageCount(), before)
            }
            assert.equal(opens, 1); assert.equal(closes, 1); assert.equal(closedAll, 1)
          } finally { if (retirement !== 'original_source') await restore() }
        })
      }
    } finally {
      await f.fixture.connectorUsageEvent.deleteMany({ where: { organizationId: own.organizationId } })
      await f.fixture.toolGrant.deleteMany({ where: { organizationId: own.organizationId } })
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
