import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { TeamScopeError } from '@nessie/db'
import { createPgSecretResolver, createPgSecretStore } from '@nessie/mcp-manage'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { buildMcpToolset } from '../../src/run/mcp-toolset.js'
import { addDeepWaterIdentityHeaders } from '../../src/run/deepwater-ledger-transport.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { notificationWorkerFixture } from '../helpers/notification-worker-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

test('toolset owner and identity assertions require real original issuer and execution sources',
  { timeout: 300_000 }, async (t) => {
    const f = await notificationWorkerFixture({ runQueueDeadlineMs: 120_000 })
    const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
    const key = 'private-toolset-fixture-only'
    const store = createPgSecretStore(f.db, key), resolver = createPgSecretResolver(f.db, key)
    try {
      const seeded = await f.run(async () => {
        const project = await f.db.project.create({ data: { ...own, name: 'Private owner toolset' } })
        const channel = await f.db.channel.create({ data: { ...own, projectId: project.id,
          label: 'Private owner toolset', slug: `owner-${randomUUID()}`, type: 'standard', visibility: 'public' } })
        const agent = await f.db.agent.create({ data: { ...own, name: 'Private owner toolset',
          ownerUserId: f.author.userId, visibility: 'team' } })
        await f.db.agentBinding.create({ data: { ...own, agentId: agent.id, channelId: channel.id } })
        const thread = await f.db.thread.create({ data: { ...own, channelId: channel.id, title: 'Private owner' } })
        const entry = await f.db.mcpCatalogEntry.create({ data: { ...own, dataKind: 'TEAM_CATALOG_ENTRY',
          ownerUserId: f.author.userId, createdBy: f.author.userId, name: `private-${randomUUID()}`,
          label: 'Private owner account', description: 'Controlled provider', protocol: 'http',
          authMethod: 'bearer', authConfig: { method: 'bearer' }, visibility: 'private', status: 'published',
          defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } })
        const ref = await store.put({ accessToken: 'ORIGINAL-PRIVATE-OWNER-SECRET' })
        const instance = await f.db.mcpServerInstance.create({ data: { ...own, catalogEntryId: entry.id,
          scopeType: 'user', scopeId: f.author.userId, installedBy: f.author.userId,
          credentialRef: ref, lifecycleState: 'active' } })
        const row = await f.db.toolRegistryEntry.create({ data: { ...own, dataKind: 'TEAM_TOOL',
          scopeKey: `mcp:${own.organizationId}:user:${f.author.userId}`, toolId: `mcp:${instance.id}:private_read`,
          label: 'Private read', description: 'Read my private account', overview: 'Read my private account',
          inputSchema: { type: 'object' }, metadata: { requiresExplicitGrant: true }, handlerKind: 'mcp',
          source: 'mcp_remote', transport: 'mcp', status: 'active', mcpInstanceId: instance.id,
          transportConfig: { transport: 'mcp', serverId: instance.id, toolName: 'private_read' } } })
        return { project, channel, agent, thread, entry, instance, row, ref }
      })
      const execution = async (person: typeof f.author) => f.runAs(person, async () => {
        const message = await f.db.message.create({ data: { ...own, threadId: seeded.thread.id,
          userId: person.userId, role: 'user', content: 'Use my own connected account.' } })
        const run = await f.db.run.create({ data: { ...own, agentId: seeded.agent.id, threadId: seeded.thread.id,
          executorToken: randomUUID(), status: 'running', principalUserId: person.userId } })
        const task = await f.db.task.create({ data: { ...own, agentId: seeded.agent.id,
          projectId: seeded.project.id, runId: run.id } })
        const payload = RunExecuteJobPayloadSchema.strict().parse({
          actorContext: { actor: { actorType: 'user', actorId: person.userId },
            tenant: { organizationId: own.organizationId, teamId: own.teamId, projectId: seeded.project.id },
            actionContext: { requestId: randomUUID() } }, agentId: seeded.agent.id, runId: run.id,
          taskId: task.id, threadId: seeded.thread.id, messageId: message.id,
        })
        return { payload, attribution: { ...own, userId: person.userId, actorId: person.userId,
          actorType: 'user' as const,
          agentId: seeded.agent.id, channelId: seeded.channel.id, runId: run.id,
          projectId: seeded.project.id, threadId: seeded.thread.id, taskId: task.id } }
      })
      const owner = await execution(f.author), peer = await execution(f.recipient)
      const runtimeContext = { agentId: seeded.agent.id, agentKind: 'shared' as const, channelId: seeded.channel.id }
      await t.test('an owner-requested shared agent uses a private connection and records its exact person', async () => {
        await f.runExecution(owner.payload, async () => {
          const sink = createConsumedSourceSink()
          let calls = 0
          const toolset = await buildMcpToolset(f.prisma, own.organizationId, null,
            owner.payload.actorContext!, runtimeContext, owner.attribution, { consumedSources: sink,
              secretResolver: resolver, dispatchMcpTool: async (input) => {
                const connection = input.spec.transport === 'mcp' ? input.spec.connection : null
                assert.ok(connection && connection.transport === 'http')
                assert.equal(connection.headers?.Authorization, 'Bearer ORIGINAL-PRIVATE-OWNER-SECRET')
                calls += 1; return { output: 'ORIGINAL-PRIVATE-OWNER-RESULT', raw: null, success: true }
              } })
          assert.equal(toolset.entries.length, 1)
          assert.equal((await toolset.dispatch(toolset.entries[0]!.exposedName, {})).output,
            'ORIGINAL-PRIVATE-OWNER-RESULT')
          assert.equal(calls, 1)
          assert.deepEqual(sink.list(), [{ scopeType: 'user', scopeId: f.author.userId }])
          assert.equal(await f.fixture.connectorUsageEvent.count({ where: { ...own, runId: owner.attribution.runId,
            connectorId: seeded.instance.id } }), 1)
        })
      })
      await t.test('a same-Team admin peer cannot advertise or resolve the owner private connection', async () => {
        let secretReads = 0
        await f.runExecutionAs(f.recipient, peer.payload, async () => {
          const toolset = await buildMcpToolset(f.prisma, own.organizationId,
            { [seeded.row.id]: true }, peer.payload.actorContext!, runtimeContext, peer.attribution,
            { secretResolver: { resolve: async () => {
            secretReads += 1; return 'REFUSED-OWNER-SECRET'
          } } })
          assert.deepEqual(toolset.entries, [])
        })
        assert.equal(secretReads, 0)
      })
      await t.test('a stored private credential that cannot resolve is not a callable capability', async () => {
        let secretReads = 0
        await f.runExecution(owner.payload, async () => {
          const toolset = await buildMcpToolset(f.prisma, own.organizationId, null,
            owner.payload.actorContext!, runtimeContext, owner.attribution,
            { secretResolver: { resolve: async (ref) => {
              assert.equal(ref, seeded.ref); secretReads += 1; return null
            } } })
          assert.deepEqual(toolset.entries, [])
        })
        assert.equal(secretReads, 1)
      })
      await t.test('an actual agent policy deny hides the owner connection before any secret read', async () => {
        let secretReads = 0
        await f.run(() => f.db.agent.update({ where: { id: seeded.agent.id },
          data: { toolPolicy: { [seeded.row.id]: false } } }))
        try {
          await f.runExecution(owner.payload, async () => {
            const current = await f.prisma.agent.findUniqueOrThrow({ where: { id: seeded.agent.id },
              select: { toolPolicy: true } })
            const toolset = await buildMcpToolset(f.prisma, own.organizationId,
              current.toolPolicy as Record<string, boolean>, owner.payload.actorContext!,
              runtimeContext, owner.attribution,
              { secretResolver: { resolve: async () => {
                secretReads += 1; return 'REFUSED-DENIED-SECRET'
              } } })
            assert.deepEqual(toolset.entries, [])
          })
          assert.equal(secretReads, 0)
        } finally { await f.run(() => f.db.agent.update({ where: { id: seeded.agent.id }, data: { toolPolicy: {} } })) }
      })
      const transport = { transport: 'http' as const, url: 'https://93.184.216.34/mcp',
        headers: { Authorization: 'Bearer FIXTURE-PRODUCT-APP-KEY', 'X-Existing': 'yes' } }
      await t.test('genuine original identity headers stay separate from the product bearer', async () => {
        await f.runExecution(owner.payload, async () => {
          const toolCallId = randomUUID()
          let calls = 0
          const result = await addDeepWaterIdentityHeaders(transport, { requestHeaders: async (input, options) => {
            assert.deepEqual(input, owner.attribution)
            assert.deepEqual(options, { requireUoaIdentity: true, toolCallId })
            calls += 1; return { 'X-Nessie-Context': 'fixture-context', 'X-UOA-Delegation': 'fixture-delegation' }
          } }, owner.attribution, toolCallId)
          assert.ok(result.transport === 'http')
          assert.deepEqual(result.headers, { ...transport.headers,
            'X-Nessie-Context': 'fixture-context', 'X-UOA-Delegation': 'fixture-delegation' })
          assert.equal(calls, 1)
        })
      })
      await t.test('missing call identity or a substituted human or sibling Team never reaches the signer', async () => {
        let calls = 0
        const identity = { requestHeaders: async () => { calls += 1; return {} } }
        await f.runExecution(owner.payload, async () => {
          await assert.rejects(addDeepWaterIdentityHeaders(transport, identity, owner.attribution, ''),
            /LEDGER_TOOL_CALL_ID_REQUIRED/)
          await assert.rejects(addDeepWaterIdentityHeaders(transport, identity,
            { ...owner.attribution, userId: f.recipient.userId }, randomUUID()), TeamScopeError)
          await assert.rejects(addDeepWaterIdentityHeaders(transport, identity,
            { ...owner.attribution, teamId: f.teams[1]!.id }, randomUUID()), TeamScopeError)
        })
        assert.equal(calls, 0)
      })
      await t.test('held signing cannot return headers after the actual original sign-in retires', async () => {
        const reached = deferred(), release = deferred()
        const pending = f.runExecution(owner.payload, async () => addDeepWaterIdentityHeaders(transport,
          { requestHeaders: async () => {
            reached.resolve(); await release.promise
            return { 'X-UOA-Delegation': 'REFUSED-LATE-IDENTITY-HEADER' }
          } }, owner.attribution, randomUUID()))
        const refused = assert.rejects(pending)
        void refused.catch(() => {})
        try {
          await Promise.race([reached.promise, pending])
          await f.fixture.authSession.update({ where: { id: f.author.sid }, data: { revokedAt: new Date() } })
        } finally { release.resolve() }
        await refused
      })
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
