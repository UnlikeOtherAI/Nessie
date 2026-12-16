import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { McpAuthError } from '@nessie/mcp-client'
import { DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, projectMcpToolDescriptors,
  readDevT3Connection, setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import { BUILTIN_TOOL_DEFINITIONS, DEV_SECTION_SCOPE, resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { createLivePersonDisplayResolver, ensureSharedAgentDm, writeMemberSupervision } from '@nessie/team-admin'
import { quota, runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import { authorizeDevEnvironment } from '../../src/run/dev-thread-authority.js'
import { authorizeContextSources, currentContextSourceReceipt } from '../../src/run/execute/context-source-authority.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { listThreadMessages } from '../../../api/src/services/message-read-model.js'
import { loadCheckpointHostOutputScopes } from '../../src/run/executor-host-output.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { createSubAgentToolAuthorizer } from '../../src/run/execute/sub-agent-authorization.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import { runToolConfinement } from '../../src/run/execute/run-tool-confinement.js'
import { INLINE_WORKER_DENIED_TOOL_IDS } from '../../src/run/inline-worker-policy.js'
import { createAgentMessage, runReplyIsRestricted } from '../../src/run/execute/agent-message.js'
import { blocksExactSpaceEgress } from '../../src/run/execute/private-conversation-write-gate.js'
import { SUPERVISED_MEMBER_WITHHELD_TOOL_IDS, supervisedRunRefusal,
  runWorksForSupervisedMember } from '../../src/run/execute/supervised-run-confinement.js'
import { authorizeToolCall, resolveAgentTools } from '../../src/run/tool-policy.js'
import type { BuiltinToolRuntimeContext as Context } from '../../src/run/tool-types.js'
import { wrapTool } from '../../src/run/tool-util.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

type Fixture = {
  prisma: PrismaClient
  seed: TicketWorkSeed
  environmentId: string
  ctx: Context
  grant: (enabled: boolean) => Promise<unknown>
  setup: (userId?: string, channelId?: string) => Promise<Context>
  readiness: (ctx: Context, args: Record<string, unknown>, calls: unknown[]) => Promise<unknown>
}

async function disclosureContext(turn: Context) {
  const { prisma, agentId, run, consumedSources } = turn
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: turn.channel.id } })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
  const task = { id: randomUUID() }
  return { agent, channel, run, task, consumedSources, boundAgentIds: [agentId], emailConversationId: null } as unknown as RunContext
}

async function nextTurn(turn: Context, context: RunContext) {
  type Args = Parameters<typeof authorizeContextSources>
  await authorizeContextSources({ prisma: turn.prisma } as Args[0],
    { actorContext: turn.actorContext } as Args[1], context, [currentContextSourceReceipt(context)])
}

async function persistedReply(turn: Context, context: RunContext, rootMessageId?: string) {
  const { prisma, agentId, run: { threadId } } = turn
  const { organizationId, teamId } = context.channel
  const content = 'T3 report ' + randomUUID()
  const reply = await createAgentMessage(prisma, context, { agentId, threadId, rootMessageId, content, role: 'assistant' })
  const read = async (viewerUserId: string) => {
    const page = await listThreadMessages(prisma, threadId, { organizationId, teamId, rootMessageId, viewerUserId,
      personDisplays: createLivePersonDisplayResolver() })
    const message = page.data.find(row => row.id === reply.id)
    assert.ok(message)
    return message.content
  }
  return { content, read, basis: reply.basis }
}

export function readinessChecks(fixture: () => Fixture) {
  for (const path of ['authorizeDevEnvironment', 'readiness']) {
    it('rechecks the ticket agent’s next turn after ' + path, async () => {
      const { ctx, grant, environmentId, readiness, seed, prisma } = fixture()
      const turn = { ...ctx, consumedSources: createConsumedSourceSink() }
      const context = await disclosureContext(turn)
      await grant(true)
      try {
        if (path === 'authorizeDevEnvironment') await authorizeDevEnvironment(turn, environmentId)
        else await readiness(turn, {}, [])
        await nextTurn(turn, context)
        assert.deepEqual(turn.consumedSources.list(), [
          { scopeType: 'project', scopeId: turn.channel.projectId },
          { scopeType: 'channel', scopeId: turn.channel.id },
        ])
        assert.deepEqual(turn.consumedSources.hostOutputScopes(), [{ scopeType: 'channel', scopeId: seed.channelId }])
        const reply = await persistedReply(turn, context)
        assert.equal(await reply.read(seed.editorId), reply.content)
        assert.equal(await reply.read(seed.outsiderId), reply.content)
        if (path !== 'readiness') {
          await prisma.toolCall.create({ data: { runId: turn.run.id, agentId: seed.agentId,
            toolName: 'dev_thread_read', inputSummary: '', startedAt: new Date() } })
          assert.deepEqual(await loadCheckpointHostOutputScopes(prisma, turn.run.id), turn.consumedSources.hostOutputScopes())
          return
        }
        const { taskId } = await prisma.agentTicketWork.findFirstOrThrow({ where: { threadId: ctx.run.threadId } })
        context.ticketWorkScope = { taskId, standing: false }
        const args = { ticketId: taskId, body: 'Checked the available T3 choices.' }
        assert.equal(blocksExactSpaceEgress({ context, isExternal: false, toolName: 'ticket_comment_add', args }), false)
        assert.equal(await runToolConfinement(prisma, { context, actorContext: ctx.actorContext,
          toolName: 'ticket_comment_add', args }), null)
        const comment = await executeBuiltinTool('ticket_comment_add', args, turn)
        assert.equal(comment.success, true, comment.output)
        assert.equal(await prisma.taskComment.count({ where: { taskId, authorAgentId: seed.agentId, body: args.body } }), 1)
      } finally { await grant(false) }
    })
  }
  it('combines ticket grants from two owners without giving setup access to the other owner', async () => {
    const { ctx, setup, seed, prisma, grant, readiness, environmentId } = fixture()
    const { organizationId, teamId, agentId, outsiderId, projectId } = seed
    const instance = await prisma.mcpServerInstance.create({ data: { organizationId,
      catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user', scopeId: outsiderId, installedBy: outsiderId,
      lifecycleState: 'active' } })
    const second = await prisma.devEnvironment.create({ data: { organizationId, teamId, instanceId: instance.id } })
    await prisma.$transaction(tx => projectMcpToolDescriptors(tx, { organizationId, instance,
      descriptors: [DEV_T3_GRANT], classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }) }))
    const tool = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
    const allow = (enabled: boolean) => setAgentToolPolicyForRegistryEntry(prisma, {
      actorUserId: outsiderId, actorTeamId: teamId, agentId, organizationId, toolRegistryEntryId: tool.id, enabled,
    })
    await grant(true)
    try {
      await allow(true)
      const turn = { ...ctx, consumedSources: createConsumedSourceSink() }
      const ids = async (context: Context) => {
        const result = await readiness(context, { projectId }, []) as { environments: { environmentId: string }[] }
        return result.environments.map(env => env.environmentId).sort()
      }
      assert.deepEqual(await ids(turn), [environmentId, second.id].sort())
      const context = await disclosureContext(turn)
      await nextTurn(turn, context)
      const reply = await persistedReply(turn, context)
      assert.equal(await reply.read(seed.editorId), reply.content)
      assert.equal(await reply.read(outsiderId), reply.content)
      assert.deepEqual(await ids(await setup()), [environmentId])
    } finally { await allow(false); await grant(false) }
  })

  it('keeps T3 reports private in a public room and a DM even after supervision starts', async () => {
    const { prisma, seed, setup, grant, readiness } = fixture()
    const { organizationId, teamId, editorId: userId, outsiderId, projectId } = seed
    const dev = { scopeType: DEV_SECTION_SCOPE, scopeId: teamId }
    const viewer = (id: string) => resolveDisclosureViewer(prisma, organizationId, id, {
      teamId, requiredScopes: [dev, { scopeType: 'project', scopeId: projectId }],
    })
    const owner = await viewer(userId)
    assert.equal(owner.kind, 'user')
    const dm = await ensureSharedAgentDm(prisma, { ...seed, userId })
    const room = async (visibility: 'public' | 'protected') => prisma.channel.create({ data: {
      organizationId, teamId, projectId, label: 'Planning', slug: 'planning-' + randomUUID(), visibility,
      agentBindings: { create: { agentId: seed.agentId } },
      ...(visibility === 'protected' ? { members: { create: [{ userId }, { userId: outsiderId }] } } : {}),
    } })
    const protectedRoom = await room('protected')
    const unjoined = await room('public')
    await grant(true)
    try {
      const refused = await setup(userId, unjoined.id)
      const attempts: unknown[] = []
      await assert.rejects(readiness(refused, { projectId }, attempts), /nextStep.*DM.*joined/)
      assert.deepEqual(attempts, [])
      await nextTurn(refused, await disclosureContext(refused))
      for (const id of [seed.channelId, protectedRoom.id, dm]) {
        const turn = await setup(userId, id)
        const consumedSources = createConsumedSourceSink()
        consumedSources.openRequestedReads({ userId, messageId: turn.run.messageId,
          scopeKeys: new Set(owner.scopes.map(scope => scope.scopeType + ':' + scope.scopeId)) })
        const run = await disclosureContext({ ...turn, consumedSources })
        run.soleReaderScopes = owner.scopes
        run.soleReaderUserId = id === dm ? userId : null
        const calls: unknown[] = []
        await readiness({ ...turn, consumedSources }, { projectId }, calls)
        assert.equal(calls.length, 2)
        assert.equal(runReplyIsRestricted(run), true)
        await nextTurn(turn, run)
        const reply = await persistedReply(turn, run, id === seed.channelId ? turn.run.messageId : undefined)
        assert.ok(reply.basis.some(s => s.scopeType === 'user' && s.scopeId === userId))
        assert.ok(reply.basis.some(s => s.scopeType === DEV_SECTION_SCOPE))
        assert.equal(await reply.read(userId), reply.content)
        if (id !== dm) assert.equal(await reply.read(outsiderId), '')
        assert.equal(blocksExactSpaceEgress({ context: run, isExternal: true, toolName: 'web_fetch' }), true)
        if (id !== dm) continue
        await prisma.teamMember.update({ where: { teamId_userId: { teamId, userId: outsiderId } }, data: { role: 'admin' } })
        const supervision = { organizationId, teamId, userId, ageBand: null, updatedByUserId: outsiderId }
        await writeMemberSupervision(prisma, { ...supervision, supervised: true })
        try {
          assert.equal(await runWorksForSupervisedMember(prisma, { organizationId, teamId, actorContext: turn.actorContext }), true)
          const admin = await viewer(outsiderId)
          assert.equal(viewerSatisfiesBasis([dev], admin), true)
          assert.equal(await reply.read(outsiderId), '')
          assert.equal(await reply.read(userId), reply.content)
        } finally {
          await writeMemberSupervision(prisma, { ...supervision, supervised: false })
          await prisma.teamMember.update({ where: { teamId_userId: { teamId, userId: outsiderId } }, data: { role: 'member' } })
        }
      }
    } finally { await grant(false) }
  })

  it('denies readiness through the inline, supervised and system-agent dispatch paths', async () => {
    const { prisma, setup } = fixture()
    const turn = await setup()
    const run = await disclosureContext(turn)
    const id = 'dev_t3_readiness'
    const allowedToolIds = new Set([id])
    const toolPolicy = { [id]: true }
    const deepWaterHandoffGuard = { suppressBuiltin: async () => false } as Parameters<typeof authorizeToolExecution>[6]['deepWaterHandoffGuard']
    assert.ok(INLINE_WORKER_DENIED_TOOL_IDS.has(id))
    const nested = createSubAgentToolAuthorizer(prisma, turn.actorContext, run, {
      allowedToolIds, resolvedToolIds: allowedToolIds, toolPolicy, deepWaterHandoffGuard,
      executorToolset: { handledNames: new Set() }, mcpToolset: { entries: [] },
    } as Parameters<typeof createSubAgentToolAuthorizer>[3], [])
    assert.equal((await nested(new Set([id]))(id, {})).decision, 'deny')
    const supervised = { ...run, supervisedMember: true }
    assert.equal((await runToolConfinement(prisma, { context: supervised, actorContext: turn.actorContext,
      toolName: id, args: {} }))?.source, 'supervised_member_gate')
    for (const context of [supervised, { ...run, agent: { ...run.agent, systemManaged: true } }]) {
      const result = await authorizeToolExecution(prisma, turn.actorContext, context, id, {}, randomUUID(), {
        agentKind: 'shared', allowedToolIds, parentAgentId: null, maySuspendForApproval: false, toolPolicy,
      }, { deepWaterHandoffGuard, emitAudit: async () => {} })
      assert.equal(result.decision, 'deny')
      assert.equal(JSON.parse(result.result.output).reason, context.supervisedMember ? 'tool_not_granted' : 'shared_agent_only')
    }
  })

  it('requires an active ticket room and Dev in the team defaults', async () => {
    const { prisma, seed, ctx, grant, readiness } = fixture()
    const { teamId, channelId: id } = seed
    const calls: unknown[] = []
    await grant(true)
    try {
      for (const field of ['archivedAt', 'deletedAt']) {
        await prisma.channel.update({ where: { id }, data: { [field]: new Date() } })
        try { await assert.rejects(readiness(ctx, {}, calls), /No access/) }
        finally { await prisma.channel.update({ where: { id }, data: { [field]: null } }) }
      }
      const data = { teamId, section: 'dev', subject: '', allowed: false }
      await prisma.teamSectionRule.create({ data })
      try { await assert.rejects(readiness(ctx, {}, calls), /No access/) }
      finally { await prisma.teamSectionRule.deleteMany({ where: data }) }
      assert.deepEqual(calls, [])
    } finally { await grant(false) }
  })

  it('refuses synthetic, replayed, mixed-author and misdirected runs before opening a connection', async () => {
    const { prisma, seed, ctx, setup, grant, readiness } = fixture()
    const { organizationId, agentId, projectId, triggerId, outsiderId } = seed
    const original = await setup()
    const { id: parentRunId, threadId } = original.run
    const delivery = await prisma.agentTriggerDelivery.create({ data: { triggerId } })
    const delegation = await prisma.agentDelegation.create({ data: { organizationId, rootRunId: parentRunId,
      parentRunId, coordinatorAgentId: agentId, targetAgentId: agentId, depth: 1, brief: 'Test', actorContext: {},
      kind: 'specialist', correlationKey: randomUUID(), returnThreadId: threadId } })
    const calls: unknown[] = []
    const reject = (turn: Context) => assert.rejects(readiness(turn, { projectId }, calls), /No access/)
    await grant(true)
    try {
      for (const data of [{ triggerId }, { triggerDeliveryId: delivery.id }, { delegationInvocationId: delegation.id },
        { launchParentRunId: parentRunId }, { continuationOfRunId: parentRunId }, { restartOfRunId: parentRunId }]) {
        const turn = await setup()
        await prisma.run.update({ where: { id: turn.run.id }, data })
        await reject(turn)
      }
      const { id } = await prisma.message.create({ data: { threadId, userId: outsiderId, role: 'user',
        content: 'Another question', metadata: { authorship: 'person' } } })
      await reject({ ...original, run: { ...original.run, batchMessageIds: [original.run.messageId, id] } })
      await reject({ ...original, actorContext: { ...original.actorContext,
        actionContext: { ...original.actorContext.actionContext, purpose: 'channel.policy' } } })
      await prisma.run.update({ where: { id: parentRunId }, data: { drainedMessageIds: [id] } })
      await reject(original)
      await reject({ ...ctx, channel: { ...ctx.channel, id: randomUUID() } })
      const noKey = await setup()
      delete noKey.executorCommandEncryptionSecret
      await assert.rejects(readiness(noKey, { projectId }, calls), /encryption key/)
      assert.deepEqual(calls, [])
    } finally { await grant(false) }
  })

  it('checks the exact project and DM, and hides whether an ungranted registration exists', async () => {
    const { prisma, seed, setup, grant, environmentId, readiness } = fixture()
    const { organizationId, teamId, projectId, editorId: userId, outsiderId } = seed
    const calls: unknown[] = []
    const dm = await setup(userId, await ensureSharedAgentDm(prisma, { ...seed, userId }))
    const other = await prisma.agent.create({ data: { organizationId, teamId, name: 'Other' } })
    const foreign = await ensureSharedAgentDm(prisma, { ...seed, agentId: other.id, userId })
    const group = await prisma.channel.create({ data: { organizationId, teamId, projectId, label: 'People',
      type: 'dm', dmKey: randomUUID(), visibility: 'private', members: { create: [{ userId }, { userId: outsiderId }] } } })
    const team = await prisma.team.create({ data: { projectId, name: 'Other team' } })
    const project = (data: { teamId?: string; visibility?: 'protected'; archivedAt?: Date; channelRoot?: boolean }) =>
      prisma.project.create({ data: { organizationId, teamId, name: 'Other', visibility: 'public', ...data } })
    const readable = await project({})
    const probe = (turn: Context, id: string) => readiness(turn, { projectId, environmentId: id }, calls)
    const missing = await probe(dm, randomUUID())
    assert.deepEqual(await probe(dm, environmentId), missing)
    await grant(true)
    try {
      assert.deepEqual(await probe(await setup(outsiderId), environmentId), missing)
      await assert.rejects(readiness(await setup(), { projectId: readable.id }, calls), /No access/)
      const archived = await project({ archivedAt: new Date() })
      try {
        await assert.rejects(readiness(dm, { projectId: archived.id }, calls), /No access/)
      } finally {
        // The archive guard also applies to fixture teardown through the organisation cascade.
        await prisma.project.update({ where: { id: archived.id }, data: { archivedAt: null } })
      }
      for (const row of [await project({ visibility: 'protected' }), await project({ teamId: team.id }),
        await project({ channelRoot: true })]) {
        await assert.rejects(readiness(dm, { projectId: row.id }, calls), /No access/)
      }
      for (const channelId of [foreign, group.id]) {
        await prisma.agentBinding.create({ data: { channelId, agentId: seed.agentId } })
        await assert.rejects(readiness(await setup(userId, channelId), { projectId }, calls), /No access/)
      }
      assert.deepEqual(calls, [])
    } finally { await grant(false) }
  })

  it('round trips the wrapped choice and keeps hostile title and model strings inside JSON fields', async () => {
    const { seed, setup, grant, environmentId, prisma } = fixture()
    const turn = await setup()
    const hostile = 'https://reader:private-value@example.test'
    const now = new Date()
    const capturedAt = now.toISOString()
    const monitorCiphertext = encryptExecutorCommandJson('dev-fixture', {
      capturedAt, os: 'windows', processor: 'fixture', cores: 16, cpu: 20, gpu: null, history: [],
      memoryUsedBytes: 2 ** 30, memoryTotalBytes: 32 * 2 ** 30, diskUsedBytes: null,
      diskTotalBytes: null, uptimeSeconds: 10, processes: [],
      subscriptions: [{ provider: 'codex', account: 'other@example.test', accountKey: 'other-member',
        plan: null, status: 'ready', checkedAt: capturedAt,
        windows: [{ id: 'a', kind: 'weekly', remainingPercent: 81, resetsAt: null }] }],
    })
    const machine = await prisma.executor.create({ data: { organizationId: seed.organizationId,
      monitorCiphertext, monitorObservedAt: now,
      pairingOwnerUserId: seed.outsiderId, pairingTeamId: seed.teamId, label: 'Other member',
      scopeKind: 'organization', status: 'online', lastSeenAt: new Date(), profiles: ['workspace_sandbox'] } })
    const providers = Array.from({ length: 40 }, (_, i) => ({ providerInstanceId: 'p' + i,
      driverKind: i === 0 ? 'codex' : 'provider' + i, constraints: [], canRunChildTask: true, models: [{ id: 'usable' }, { id: hostile }] }))
    const client = new DevT3Client(async name => ({
      content: [], isError: false, structuredContent: name === 't3_project_read'
        ? { id: 'demo', defaultModelSelection: { instanceId: 'p0', model: 'm'.repeat(201) } }
        : name === 't3_project_list' ? { projects: [{ id: 'demo', title: hostile }], nextCursor: null } : { providers },
    }), async () => {})
    const invoke = async (args: Record<string, unknown>) => {
      const result = await wrapTool('', () => runDevT3Readiness(turn, { projectId: seed.projectId, ...args }, async () => client))
      assert.equal(result.success, true, result.output)
      assert.ok(!result.output.includes('private-value'))
      return JSON.parse(result.output)
    }
    await grant(true)
    try {
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
      const report = await invoke({})
      const [env] = report.environments
      assert.equal(env.projects.length, 1)
      assert.equal(env.choices[0].models.length, 2)
      assert.deepEqual(report.machineQuotas[0], { machineId: machine.id, provider: 'codex',
        bucket: 'unknown', shared: 'unknown', checkedAt: null })
      assert.ok(report.omittedQuotas > 0)
      assert.equal(report.machineQuotas.length + report.omittedQuotas, providers.length)
      const selection = { environmentId, t3ProjectId: 'demo', choiceId: env.choices[0].choiceId,
        model: 'usable', observedAt: env.observedAt, reason: 'Fixture' }
      assert.equal((await invoke({ selection })).preflight.catalogMatch, true)
    } finally {
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
      await grant(false)
    }
  })

  it('bounds escaped JSON through the builtin wrapper and reads a project beyond the first 200 directly', async () => {
    const { seed, setup, grant } = fixture()
    const turn = await setup()
    let fail = false
    const client = new DevT3Client(async (name, args) => {
      if (name === 't3_project_read') {
        assert.equal(args.projectId, '250')
        if (fail) throw new Error('offline')
        return { content: [], isError: false, structuredContent: { id: '250',
          defaultModelSelection: { instanceId: 'codex', model: 'm', options: [{ id: 'reasoning', value: 'high' }] } } }
      }
      const structuredContent = name === 't3_project_list'
        ? { projects: Array.from({ length: 50 }, (_, i) => ({ id: String(i), title: '\u0001'.repeat(200) })), nextCursor: 50 }
        : { providers: Array.from({ length: 24 }, (_, n) => ({ providerInstanceId: 'provider-' + n, driverKind: 'codex',
          constraints: [], canRunChildTask: true, models: Array.from({ length: 80 }, (_, i) => ({ id: 'm' + i })) })) }
      return { content: [], isError: false, structuredContent }
    }, async () => {})
    await grant(true)
    try {
      for (fail of [false, true]) {
        const result = await wrapTool('', () => runDevT3Readiness(turn, { projectId: seed.projectId,
          t3ProjectId: '250' }, async () => client))
        assert.equal(result.success, true)
        assert.ok(result.output.length <= 28_000)
        const [env] = JSON.parse(result.output).environments
        assert.equal(env.projectsTruncated, true)
        assert.ok(env.projects.length > 0 && env.projects.length <= 50)
        assert.ok(env.choices.length && env.omittedProviders > 0)
        assert.equal(fail ? env.userDecision.projectDefault : env.userDecision.projectDefault.effort, fail ? 'unknown' : 'high')
      }
    } finally { await grant(false) }
  })

  it('records a confirmed 401 without registering a routine and refuses the next discovery connection', async () => {
    const { prisma, seed, environmentId } = fixture()
    const env = await prisma.devEnvironment.findUniqueOrThrow({ where: { id: environmentId } })
    const instanceId = env.instanceId!
    const credentialRef = randomUUID()
    await prisma.mcpServerInstance.update({ where: { id: instanceId }, data: { credentialRef,
      transportConfig: { transport: 'http', url: 'https://example.test/mcp' } } })
    let calls = 0
    const connect = () => readDevT3Connection(prisma, { resolve: async () => 'fixture' }, seed.organizationId,
      instanceId, undefined, async () => { calls++; throw new McpAuthError('Denied', { statusCode: 401 }) })
    const controller = new AbortController()
    const late = await readDevT3Connection(prisma, { resolve: async () => 'fixture' }, seed.organizationId,
      instanceId, controller.signal, async () => {
        controller.abort()
        throw new McpAuthError('Too late', { statusCode: 401 })
      })
    await assert.rejects(late.capabilities(), { state: 'unreachable' })
    assert.equal(await prisma.mcpCredentialFailure.count({ where: { instanceId, credentialRef } }), 0)
    const client = await connect()
    await assert.rejects(client.capabilities(), { state: 'signed_out' })
    assert.equal(await prisma.mcpCredentialFailure.count({ where: { instanceId, credentialRef } }), 1)
    assert.equal(await prisma.agentTriggerMcpDependency.count({ where: { instanceId } }), 0)
    await assert.rejects(connect(), { state: 'signed_out' })
    assert.equal(calls, 1)
  })

  it('offers ordinary shared agents the setup route without a grant and withholds it from other agents', () => {
    const id = 'dev_t3_readiness'
    const enabled = new Set([id])
    const definitions = BUILTIN_TOOL_DEFINITIONS
    const policy = { [id]: true }
    assert.ok(resolveAgentTools(enabled, definitions, null, null, 'shared').allowedIds.has(id))
    for (const [kind, parent, options] of [['personal_assistant', null, {}], ['shared', 'parent', {}],
      ['shared', null, { agentSystemSlug: 'designer' }], ['shared', null, { systemManaged: true }]] as const) {
      assert.equal(resolveAgentTools(enabled, definitions, policy, parent, kind, options).allowedIds.has(id), false)
      assert.equal(authorizeToolCall(id, enabled, definitions, policy, parent, kind, options).allowed, false)
    }
    assert.equal(resolveAgentTools(enabled, definitions, null, null, 'shared',
      { withheldToolIds: SUPERVISED_MEMBER_WITHHELD_TOOL_IDS }).allowedIds.has(id), false)
    assert.ok(supervisedRunRefusal(id, true))
  })

  it('uses the minimum window only for complete, unambiguous machine readings', () => {
    const reading = { provider: 'codex', shared: 'same', checkedAt: new Date().toISOString(),
      remainingPercent: 50, subscriptionsIncomplete: false }
    for (const [remainingPercent, bucket] of [[50, 'plenty'], [15, 'some'], [14, 'low']] as const) {
      assert.equal(quota('codex', [reading, { ...reading, remainingPercent }]).bucket, bucket)
    }
    for (const other of [{ ...reading, subscriptionsIncomplete: true }, { ...reading, remainingPercent: null },
      { ...reading, shared: 'different' }, { ...reading, shared: 'unknown' }]) {
      assert.equal(quota('codex', [reading, other]).bucket, 'unknown')
    }
    assert.equal(quota('claude', [reading]).bucket, 'unknown')
  })
}
