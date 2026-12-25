import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { DevT3Client, readProjectSetup } from '@nessie/mcp-manage'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import { runProjectSetupRead } from '../../src/run/pa-tools/project-setup.js'
import { loadCheckpointHostOutputScopes } from '../../src/run/executor-host-output.js'
import type { BuiltinToolRuntimeContext as Context } from '../../src/run/tool-types.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import type { Fixture } from './dev-t3-readiness-checks.js'
import { bindFixtureDevHost } from './dev-verified-host.js'

export function projectSetupChecks(fixture: () => Fixture) {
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
    assert.match(first.authority, /neither allows nor refuses a launch/)
    assert.ok(first.missing.some((row: { who: string }) => row.who === 'computer owner'))
    const { id, version } = first.reference
    const resume = { projectId, agentId, resume: { id, version } }
    const machine = await prisma.executor.create({ data: { organizationId, pairingTeamId: teamId,
      pairingOwnerUserId: userId, status: 'online', scopeKind: 'private', label: 'Private computer',
      privateAssignments: { create: { agentId, role: 'use', principalKind: 'agent' } } } })
    try {
      await grant(true)
      await bindFixtureDevHost(prisma, environmentId, machine.id)
      const second = await runProjectSetupRead(room, resume)
      assert.doesNotMatch(second.outputPreview, /Which models|Private computer|example.test/)
      const report = JSON.parse(second.outputPreview)
      assert.equal(report.computerAssigned, true)
      assert.deepEqual(report.columnIds, args.columnIds)
      assert.equal('authorisedToLaunch' in report, false)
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
      pairingOwnerUserId: editorId, status: 'online', scopeKind: 'private', devKind: 'team',
      lastSeenAt: new Date(), label: 'Team machine',
      privateAssignments: { create: { agentId, role: 'use', principalKind: 'agent' } } } })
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
      await bindFixtureDevHost(prisma, environmentId, machine.id)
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
      assert.equal(JSON.parse((await read()).outputPreview).agent.id, agentId)
      await assert.rejects(read({ ...ctx, run: { ...ctx.run, resumedByUserId: seed.editorId } }))
      for (const key of ['continuationOfRunId', 'restartOfRunId'] as const) {
        await prisma.run.update({ where: { id }, data: { [key]: live.run.id } })
        await assert.rejects(read())
        await prisma.run.update({ where: { id }, data: { [key]: null } })
      }
    }
  })
}
