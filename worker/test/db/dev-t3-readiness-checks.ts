import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { McpAuthError } from '@nessie/mcp-client'
import { DevT3Client, readDevT3Connection, readProjectSetup } from '@nessie/mcp-manage'
import { BUILTIN_TOOL_DEFINITIONS, DEV_SECTION_SCOPE, resolveDisclosureViewer, viewerSatisfiesBasis } from '@nessie/runtime'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { ensureSharedAgentDm, writeMemberSupervision } from '@nessie/team-admin'
import { runProjectSetupRead } from '../../src/run/pa-tools/project-setup.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { loadCheckpointHostOutputScopes } from '../../src/run/executor-host-output.js'
import { quota, runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { roomShareOf, runReplyIsRestricted } from '../../src/run/execute/agent-message.js'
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

export function readinessChecks(fixture: () => Fixture) {
  it('Configure without starting, then admit one ticket — resume after the Computer connects, reject borrowed authority', async () => {
    const { prisma, setup, grant, seed, environmentId } = fixture()
    const { projectId, boardId, agentId, organizationId, teamId, editorId: userId } = seed
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    const policy = agent.toolPolicy as Record<string, boolean>
    const operator = (enabled: boolean) => prisma.agent.update({ where: { id: agentId },
      data: { toolPolicy: { ...policy, project_operator: enabled } } })
    await operator(true)
    const dmId = await ensureSharedAgentDm(prisma, { ...seed, userId })
    const args = { projectId, boardId, agentId, columnIds: [seed.columns.inProgress] }
    const dm = await setup(userId, dmId)
    const room = await setup()
    const plan = JSON.parse((await runProjectSetupRead(dm, { projectId, agentId })).outputPreview)
    assert.equal(plan.missing.some((row: { item: string }) => row.item.includes('column')), false)
    assert.equal(plan.nextLink, plan.missing[0].link)
    assert.equal(plan.missing.some((row: { item: string }) => row.item.includes('_')), false)
    await prisma.toolCall.create({ data: { runId: dm.run.id, agentId, toolName: 'project_setup_read',
      inputSummary: '', startedAt: new Date() } })
    assert.deepEqual(await loadCheckpointHostOutputScopes(prisma, dm.run.id), [{ scopeType: 'channel', scopeId: dmId }])
    const first = JSON.parse((await runProjectSetupRead(dm, args)).outputPreview)
    assert.equal(first.computerAssigned, false)
    assert.equal(first.authorisedToLaunch, false)
    assert.ok(first.missing.some((row: { who: string }) => row.who === 'computer owner'))
    const { id, version } = first.reference
    const resume = { projectId, agentId, resume: { id, version } }
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: userId, status: 'online', scopeKind: 'private', label: 'Private computer',
      privateAssignments: { create: { agentId, role: 'use', principalKind: 'agent' } } } })
    try {
      await grant(true)
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
      const second = await runProjectSetupRead(room, resume)
      assert.doesNotMatch(second.outputPreview, /Which models|Private computer|example.test/)
      const report = JSON.parse(second.outputPreview)
      assert.equal(report.computerAssigned, true)
      assert.deepEqual(report.columnIds, args.columnIds)
      assert.equal(report.authorisedToLaunch, false)
      const calls: unknown[] = []
      const ctx = { db: prisma, actor: room.actorContext, resolver: room.mcpSecrets!.resolver,
        connect: async () => new DevT3Client(async (tool, input) => {
          calls.push([tool, input])
          return { isError: false, content: [], structuredContent: { id: 'chosen', defaultModelSelection: null } }
        }, async () => {}) }
      const selected = { ...resume, environmentId, t3ProjectId: 'chosen' }
      const fresh = await readProjectSetup(ctx, selected, 'project')
      assert.deepEqual(fresh?.t3, { reachable: true, confirmed: false, granted: true, paired: true })
      const revokedDuringRead = await readProjectSetup({ ...ctx,
        connect: async () => new DevT3Client(async (tool, input) => {
          calls.push([tool, input])
          await grant(false)
          return { isError: false, content: [], structuredContent: { id: 'chosen', defaultModelSelection: null } }
        }, async () => {}),
      }, selected, 'project')
      assert.equal(revokedDuringRead?.t3.granted, false)
      assert.equal((await readProjectSetup(ctx, selected, 'project'))?.t3.granted, false)
      assert.deepEqual(calls, Array(2).fill(['t3_project_read', { projectId: 'chosen' }]))
      await assert.rejects(runProjectSetupRead(dm, resume))
      const other = AuthorizedActionContextSchema.parse({ ...room.actorContext,
        tenant: { organizationId, teamId: randomUUID() } })
      assert.equal(await readProjectSetup({ ...ctx, actor: other }, resume, 'project'), null)
      await assert.rejects(runProjectSetupRead(await setup(seed.outsiderId), resume))
      await assert.rejects(runProjectSetupRead(room, { ...resume, resume: { id, version: 2 } }))
      await assert.rejects(runProjectSetupRead({ ...room, run: { ...room.run, interactive: false } }, resume))
      await prisma.agentBinding.deleteMany({ where: { channelId: seed.channelId, agentId } })
      try { await assert.rejects(runProjectSetupRead(room, resume)) } finally {
        await prisma.agentBinding.create({ data: { channelId: seed.channelId, agentId } })
      }
      await operator(false)
      await assert.rejects(runProjectSetupRead(room, resume))
      await operator(true)
      await prisma.projectSetupReference.update({ where: { id }, data: { expiresAt: new Date(0) } })
      await assert.rejects(runProjectSetupRead(room, resume))
    } finally {
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
      await prisma.executor.delete({ where: { id: machine.id } })
      await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: policy } })
    }
  })

  it('pins the selected repository, environment, T3 project and granted team Computer across resume', async () => {
    const { prisma, setup, grant, seed, environmentId } = fixture()
    const { organizationId, teamId, agentId, editorId, projectId, boardId } = seed
    const room = await setup()
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
    const policy = agent.toolPolicy as Record<string, boolean>
    await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: { ...policy, project_operator: true } } })
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: editorId, status: 'online', scopeKind: 'organization', devKind: 'team',
      lastSeenAt: new Date(), label: 'Team machine' } })
    const connection = await prisma.boardSourceConnection.create({ data: { organizationId, selectedTeamId: teamId,
      ownerUserId: editorId, provider: 'github', externalAccountId: randomUUID() } })
    const epoch = await prisma.boardSourceAuthorityEpoch.create({ data: { organizationId, teamId,
      connectionId: connection.id, ownerUserId: editorId,
      authorizerOrigin: JSON.parse(JSON.stringify(room.actorContext)),
      accessTokenCiphertext: 'unused', keyVersion: 'fixture' } })
    await prisma.boardSourceConnection.update({ where: { id: connection.id },
      data: { currentAuthorityEpochId: epoch.id } })
    const repository = await prisma.boardSource.create({ data: { organizationId, projectId, provider: 'github',
      name: 'Fixture', createdByUserId: editorId, connectionId: connection.id, containerKey: randomUUID(),
      container: { kind: 'repository', owner: 'fixtures', repo: 'setup' }, healthState: 'active' } })
    try {
      await grant(true)
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
      const calls: unknown[] = []
      let remoteUrl = 'git@github.com:Fixtures/Setup.git'
      const ctx = { db: prisma, actor: room.actorContext, resolver: room.mcpSecrets!.resolver,
        encryption: room.executorCommandEncryptionSecret, humanAuthority: localFixtureAdmission(prisma),
        connect: async () => new DevT3Client(async (name, input) => {
          calls.push([name, input])
          return { isError: false, content: [], structuredContent: { id: 'selected', defaultModelSelection: null,
            repositoryIdentity: { locator: { source: 'git-remote', remoteUrl } } } }
        }, async () => {}) }
      const selection = { projectId, agentId, boardId, repositoryId: repository.id, computerId: machine.id,
        environmentId, t3ProjectId: 'selected' }
      const first = await readProjectSetup(ctx, selection, 'private')
      assert.ok(first?.reference)
      assert.equal(first.testRouteAvailable, true)
      const { id, version } = first.reference
      assert.equal(version, 1)
      const resume = { projectId, agentId, resume: { id, version } } as const
      const stored = await prisma.projectSetupReference.findUniqueOrThrow({ where: { id } })
      for (const key of ['repositoryId', 'environmentId', 'computerId', 't3ProjectId'] as const) {
        assert.equal(stored[key], selection[key])
        assert.equal(await readProjectSetup(ctx, { ...resume, [key]: randomUUID() }, 'project'), null)
      }
      await prisma.executor.update({ where: { id: machine.id }, data: { devPausedAt: new Date() } })
      const second = await readProjectSetup(ctx, resume, 'project')
      assert.equal(second?.t3.reachable, true)
      assert.equal(second?.t3.confirmed, true)
      assert.equal(second?.computerAssigned, true)
      assert.equal(second?.testRouteAvailable, false)
      assert.deepEqual(calls, Array(2).fill(['t3_project_read', { projectId: 'selected' }]))
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
      assert.equal(await readProjectSetup(ctx, resume, 'project'), null)
      assert.equal(calls.length, 2, 'never open a changed environment')
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: machine.id } })
      remoteUrl = 'https://github.com/fixtures/different'
      const mismatch = await readProjectSetup(ctx, selection, 'project')
      assert.equal(mismatch?.t3.reachable, true)
      assert.equal(mismatch?.t3.confirmed, false)
      assert.ok(mismatch?.missing.some(item => item.item === 'Check the selected T3 project and computer'))
      assert.equal(calls.length, 3, 'one provider read reports both reachability and repository match')
      assert.ok(!JSON.stringify(mismatch).includes(remoteUrl))
      const privateRead = await readProjectSetup(ctx, selection, 'private')
      assert.equal(privateRead?.t3.reachable, true)
      assert.equal(privateRead?.t3.confirmed, false)
      assert.equal(privateRead.reference, undefined, 'do not save a mismatched selection')
      assert.equal(await readProjectSetup(ctx, resume, 'project'), null)
      remoteUrl = 'https://github.com/fixtures/setup'
      await prisma.boardSourceAuthorityEpoch.update({ where: { id: epoch.id }, data: { revokedAt: new Date() } })
      assert.equal(await readProjectSetup(ctx, resume, 'project'), null)
      const temporary = await prisma.board.create({ data: { organizationId, projectId, name: 'Temporary', position: 99 } })
      const reference = await prisma.projectSetupReference.create({ data: {
        ...stored, id: randomUUID(), boardId: temporary.id,
      } })
      await prisma.board.delete({ where: { id: temporary.id } })
      assert.equal(await prisma.projectSetupReference.findUnique({ where: { id: reference.id } }), null)
      assert.ok(await prisma.projectSetupReference.findUnique({ where: { id } }))
      const keys = await prisma.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM pg_constraint
        WHERE conrelid = 'project_setup_references'::regclass AND contype = 'f' AND confdeltype = 'c'`
      assert.equal(keys[0]?.count, 6)
    } finally {
      await grant(false)
      await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
      await prisma.executor.delete({ where: { id: machine.id } })
      await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: policy } })
    }
  })

  it('Project Manager and Designer inspect setup only on the original interactive turn', async () => {
    const { prisma, seed, setup } = fixture()
    const { organizationId, projectId, agentId } = seed
    for (const systemSlug of ['project-manager', 'agent-designer']) {
      const actor = await prisma.agent.create({ data: { organizationId, name: systemSlug, systemSlug,
        systemManaged: true } })
      const live = await setup()
      const { id } = await prisma.run.create({ data: { threadId: live.run.threadId, agentId: actor.id,
        principalUserId: seed.editorId, status: 'running', triggerMessageId: live.run.messageId } })
      const ctx = { ...live, agentId: actor.id, run: { ...live.run, id },
        channel: { ...live.channel, systemChannelType: 'system_agent' },
        runContext: { agent: { systemSlug } } } as unknown as Context
      const read = (context = ctx) => runProjectSetupRead(context, { projectId, agentId })
      assert.equal(JSON.parse((await read()).outputPreview).authorisedToLaunch, false)
      await assert.rejects(read({ ...ctx, run: { ...ctx.run, resumedByUserId: seed.editorId } }))
      for (const key of ['continuationOfRunId', 'restartOfRunId'] as const) {
        await prisma.run.update({ where: { id }, data: { [key]: live.run.id } })
        await assert.rejects(read())
        await prisma.run.update({ where: { id }, data: { [key]: null } })
      }
    }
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
    await grant(true)
    try {
      for (const id of [seed.channelId, dm]) {
        const turn = await setup(userId, id)
        const channel = await prisma.channel.findUniqueOrThrow({ where: { id } })
        const consumedSources = createConsumedSourceSink()
        consumedSources.openRequestedReads({ userId, messageId: turn.run.messageId,
          scopeKeys: new Set(owner.scopes.map(scope => scope.scopeType + ':' + scope.scopeId)) })
        const run = { run: turn.run, channel, consumedSources, boundAgentIds: [seed.agentId],
          soleReaderScopes: owner.scopes, soleReaderUserId: id === dm ? userId : null,
          emailConversationId: null } as unknown as RunContext
        const calls: unknown[] = []
        await readiness({ ...turn, consumedSources }, { projectId }, calls)
        assert.equal(calls.length, 2)
        assert.equal(runReplyIsRestricted(run), true)
        const share = roomShareOf(run)
        assert.equal(share.requestedBy, null)
        assert.ok(share.restriction.some(s => s.scopeType === 'user' && s.scopeId === userId))
        assert.ok(share.restriction.some(s => s.scopeType === DEV_SECTION_SCOPE))
        assert.equal(viewerSatisfiesBasis(share.restriction, owner), true)
        assert.equal(viewerSatisfiesBasis(share.restriction, await viewer(outsiderId)), false)
        assert.equal(blocksExactSpaceEgress({ context: run, isExternal: true, toolName: 'web_fetch' }), true)
        if (id !== dm) continue
        await prisma.teamMember.update({ where: { teamId_userId: { teamId, userId: outsiderId } }, data: { role: 'admin' } })
        const supervision = { organizationId, teamId, userId, ageBand: null, updatedByUserId: outsiderId }
        await writeMemberSupervision(prisma, { ...supervision, supervised: true })
        try {
          assert.equal(await runWorksForSupervisedMember(prisma, { organizationId, teamId,
            actorContext: turn.actorContext }), true)
          const admin = await viewer(outsiderId)
          assert.equal(viewerSatisfiesBasis([dev], admin), true)
          assert.equal(viewerSatisfiesBasis(roomShareOf(run).restriction, admin), false)
        } finally {
          await writeMemberSupervision(prisma, { ...supervision, supervised: false })
          await prisma.teamMember.update({ where: { teamId_userId: { teamId, userId: outsiderId } }, data: { role: 'member' } })
        }
      }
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
