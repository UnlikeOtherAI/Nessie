import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type test from 'node:test'
import { recordManualStartDelivery } from '@nessie/db'
import { STANDALONE_T3_BRIDGE_VERSION } from '@nessie/schemas'
import { pollExecutorCommandInTransaction } from '../src/executor-commands.js'
import { readExecutorCommandResult } from '../src/executor-command-results.js'
import { devRunningCount } from '../src/dev-machine-state.js'
import { verifiedDevEnvironmentMachine } from '../src/dev-environment-machine.js'
import { encryptExecutorCommandJson, executorCommandArgumentDigest } from '../src/executor-command-codec.js'
import { launchLocalApps, leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

type World = Awaited<ReturnType<typeof seedLeaseWorld>>
type Launch = Awaited<ReturnType<typeof launchLocalApps>>
type CommandFactory = (world: World, launch: Launch, key: string, args?: Record<string, unknown>) => Promise<string>

export function standalonePollChecks(dbTest: typeof test, nativeStart: CommandFactory, secret: string) {
  dbTest('counts pending linked T3 starts on legacy Computers assigned to the selected team', async () => {
    const db = leaseTestPrisma()
    const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder' })
    const { agentId, executorId, holderId, organizationId, projectId, threadId } = world
    const teamId = world.holderContext.tenant.teamId!
    const host = 'legacy-t3.example.test'
    const scope = { teamId, organizationId }
    const catalog = await db.mcpCatalogEntry.create({ data: { name: randomUUID(), label: 'Fixture T3', description: '',
      protocol: 'http', authMethod: 'oauth2', createdBy: holderId } })
    const instance = await db.mcpServerInstance.create({ data: { organizationId, catalogEntryId: catalog.id,
      scopeType: 'user', scopeId: holderId, installedBy: holderId, lifecycleState: 'active',
      transportConfig: { transport: 'http', url: `https://${host}/mcp` } } })
    const environment = await db.devEnvironment.create({
      data: { ...scope, instanceId: instance.id, machineId: executorId },
    })
    try {
      const now = new Date()
      await db.executor.update({ where: { id: executorId }, data: { pairingTeamId: null, lastSeenAt: now,
        t3ConnectHost: host, t3ConnectObservedAt: now,
        teamAccess: { create: { teamId } } } })
      const task = await db.task.create({ data: { organizationId, projectId, title: 'Pending ticket' } })
      const run = await db.run.create({ data: { agentId, threadId, status: 'running' } })
      await db.devThreadLink.create({ data: { ...scope, projectId, taskId: task.id, runId: run.id, agentId,
        environmentId: environment.id, remoteProjectId: 'repo', requestKey: randomUUID(), title: 'Pending',
        requestDigest: 'fixture', credentialDigest: 'fixture', role: 'implementer' } })
      assert.equal(await verifiedDevEnvironmentMachine(db, scope, instance.id, executorId), executorId)
      assert.equal(await devRunningCount(db, executorId), 1)
      await db.executorTeamAccess.delete({ where: { executorId } })
      assert.equal(await verifiedDevEnvironmentMachine(db, scope, instance.id, executorId), null)
      assert.equal(await devRunningCount(db, executorId), 0)
    } finally {
      await db.devThreadLink.deleteMany({ where: { environmentId: environment.id } })
      await db.devEnvironment.delete({ where: { id: environment.id } })
      await db.mcpServerInstance.delete({ where: { id: instance.id } })
      await db.mcpCatalogEntry.delete({ where: { id: catalog.id } })
      await world.cleanup()
      await db.$disconnect()
    }
  })

  dbTest('server poll authorizes a selected-team T3 launch and uses reconcile-only for a lost receipt', async () => {
    const db = leaseTestPrisma()
    const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
    const { agentId, channelId, executorId, holderId, organizationId, projectId } = world
    const teamId = world.holderContext.tenant.teamId!
    const now = new Date()
    const capturedAt = now.toISOString()
    try {
      await db.teamMember.create({ data: { teamId, userId: holderId } })
      await db.project.update({ where: { id: projectId }, data: { teamId } })
      await db.projectMember.create({ data: { projectId, userId: holderId, role: 'owner' } })
      await db.channelMember.create({ data: { channelId, userId: holderId } })
      await db.agent.update({ where: { id: agentId }, data: { teamId } })
      const callbackId = randomUUID(), generation = randomUUID()
      const repository = { host: 'forge.example', repository: 'team/app' }
      const task = await db.task.create({ data: { organizationId, projectId, title: 'Repository fixture' } })
      const verify = (repo: typeof repository, scopeTeam = teamId, base = 'main') => db.agentTrigger.create({ data: {
        agentId, enabled: true, status: 'active', type: 'webhook',
        scopeProjectId: projectId, targetChannelId: channelId, config: { repositorySource: {
          ...repo, base, head: '0'.repeat(40), actor: 'tester', provider: 'forgejo', repositoryId: '1',
          projectId, teamId: scopeTeam, pr: 1, ticketId: task.id, readable: ['checks'], generation, callbackId,
          subscribed: ['checks'], observed: [], testing: false, proof: 'confirmed', hookId: '1',
          proofCallbackId: callbackId, proofGeneration: generation, proofHookId: '1',
        } } } })
      await db.executor.update({ where: { id: executorId }, data: { localMcpObservedAt: now,
        localMcp: [{ server: 't3-code', available: true, observedAt: capturedAt, serverVersion: '1.0.0' }],
        monitorObservedAt: now, monitorCiphertext: encryptExecutorCommandJson(secret, {
          capturedAt, os: 'windows', processor: 'fixture', cpu: 4, gpu: null, history: [], memoryUsedBytes: 8,
          memoryTotalBytes: 100, diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 45,
          processes: [], subscriptions: [],
        }), devMonitorCiphertext: encryptExecutorCommandJson(secret, { capturedAt, activeT3Sessions: 0,
          activeT3ThreadIds: [], toolchain: { git: 'available' } }) } })
      const launch = await launchLocalApps(world)
      await db.run.update({ where: { id: launch.run.id }, data: { status: 'running', principalUserId: holderId } })
      const request = { projectId, project: 'local', requestKey: randomUUID(), message: 'Run the checks.' }
      const poll = (commandId: string) => db.$transaction(tx => pollExecutorCommandInTransaction(tx, secret, executorId,
        new Date(), { actorContext: world.holderContext, commandId }))
      const result = (id: string) => readExecutorCommandResult(db, secret, id, world.holderContext)
      await verify({ host: 'different-team.example', repository: 'hidden/foreign' }, randomUUID())
      const noWebhook = await nativeStart(world, launch, 'no-webhook', request)
      assert.equal(await poll(noWebhook), null)
      assert.equal((await result(noWebhook))?.code, 't3_repository_webhook_required')
      assert.deepEqual((await result(noWebhook))?.repositories, [])
      await verify(repository)
      const unapproved = await nativeStart(world, launch, 'wrong-repository', { ...request, repository: 'other/app' })
      assert.equal(await poll(unapproved), null)
      assert.equal((await result(unapproved))?.code, 't3_repository_selection_required')
      const legacy = await nativeStart(world, launch, 'old-computer', request)
      assert.equal(await poll(legacy), null)
      assert.equal((await readExecutorCommandResult(db, secret, legacy, world.holderContext))?.code,
        't3_bridge_upgrade_required')
      await db.executor.update({ where: { id: executorId }, data: { localMcp: [{ server: 't3-code', available: true,
        observedAt: capturedAt, serverVersion: STANDALONE_T3_BRIDGE_VERSION }] } })
      await verify({ host: 'forge.example', repository: 'team/api' })
      const ambiguous = await nativeStart(world, launch, 'pick-repository', request)
      assert.equal(await poll(ambiguous), null)
      assert.deepEqual((await result(ambiguous))?.repositories, [
        { repository: 'forge.example/team/api', baseRef: 'origin/main' },
        { repository: 'forge.example/team/app', baseRef: 'origin/main' },
      ])
      const selected = { ...request, repository: 'Team/App' }
      const first = await nativeStart(world, launch, 'approved', selected)
      const authority = { teamId, projectId, ...repository, baseRef: 'origin/main' }
      const delivered = await poll(first)
      assert.deepEqual(delivered?.payload.standaloneT3Authority, authority)
      const { name } = await db.project.findUniqueOrThrow({ where: { id: projectId } })
      const titled = (args: unknown) => (args as { arguments: { title?: string } }).arguments.title
      assert.equal(titled(delivered?.payload.args), name + ': Run the checks.')
      // The Computer refuses a payload whose digest it cannot repeat.
      assert.equal(delivered?.argumentDigest, executorCommandArgumentDigest(delivered!.payload))
      assert.equal((await db.executorCommand.findUniqueOrThrow({ where: { id: first } })).argumentDigest,
        delivered?.argumentDigest)
      const retry = await nativeStart(world, launch, 'retry', { ...request, repository: 'forge.example/team/app' })
      assert.deepEqual((await poll(retry))?.payload.standaloneT3Authority, { ...authority, reconcileOnly: true })
      assert.equal(await devRunningCount(db, executorId), 1)
      await db.executorCommand.update({ where: { id: first }, data: { cancelRequestedAt: new Date() } })
      assert.equal(await poll(first), null)
      assert.equal(await db.devSessionSlot.count({ where: { commandId: first } }), 0)
      assert.equal(await db.devT3LaunchRoute.count({ where: { commandId: first } }), 0)

      // A typed message records its own delivery, so its run names that receipt's trigger.
      const typed = await nativeStart(world, launch, 'typed-message',
        { ...selected, title: 'Nessie: KEY-7 · Přihlášení' })
      const chat = await db.$transaction(tx => recordManualStartDelivery(tx, world.holderContext, { agentId }, {
        kind: 'conversation_message', actionKey: 'ordinary', subjectId: launch.message.id,
        binding: { channelId, threadId: world.threadId, principalUserId: null, uoaSubject: null } }))
      const { triggerId, triggerDeliveryId } = chat
      await db.message.update({ where: { id: launch.message.id }, data: { metadata: { authorship: 'person' } } })
      const setRun = (data: { triggerId: string | null; triggerDeliveryId: string | null }) =>
        db.run.update({ where: { id: launch.run.id }, data })
      await setRun({ triggerId, triggerDeliveryId })
      await db.project.update({ where: { id: projectId }, data: { abbreviation: 'KEY' } })
      const start = (await poll(typed))?.payload
      assert.deepEqual(start?.standaloneT3Authority, authority)
      assert.equal(titled(start?.args), name + ': Přihlášení')
      // A rule's run is refused, even when a person wrote the message it answers.
      const rule = await db.agentTrigger.create({ data: { agentId, type: 'manual', enabled: false, status: 'paused' } })
      const fired = await db.agentTriggerDelivery.create({ data: { triggerId: rule.id, dedupeKey: randomUUID(),
        source: 'schedule', status: 'delivered', payload: {} } })
      await setRun({ triggerId: rule.id, triggerDeliveryId: fired.id })
      assert.equal(await poll(typed), null)
      assert.equal((await result(typed))?.code, 't3_project_access_required')
      await setRun({ triggerId: null, triggerDeliveryId: null })

      const reserved = await nativeStart(world, launch, 'refuse-at-delivery', selected)
      assert.deepEqual((await poll(reserved))?.payload.standaloneT3Authority, authority)
      await db.agentTrigger.updateMany({ where: { scopeProjectId: projectId }, data: { enabled: false } })
      assert.equal(await poll(reserved), null)
      assert.equal((await result(reserved))?.code, 't3_repository_webhook_required')
      assert.equal(await db.devSessionSlot.count({ where: { commandId: reserved } }), 0)
      assert.equal(await db.devT3LaunchRoute.count({ where: { commandId: reserved } }), 0)

      const release = { ...repository, repository: 'team/release' }
      const broken = { ...repository, repository: 'team/broken' }
      await verify(release, teamId, 'release+hotfix')
      for (const invalid of ['-dash', 'release..hotfix', 'branch@{x}', 'branch.lock', 'a//b']) {
        await verify(broken, teamId, invalid)
      }
      const invalid = await nativeStart(world, launch, 'invalid-base', { ...request, repository: 'team/broken' })
      assert.equal(await poll(invalid), null)
      assert.deepEqual((await result(invalid))?.repositories,
        [{ repository: 'forge.example/team/release', baseRef: 'origin/release+hotfix' }])
      const setVersion = (serverVersion: string) => db.executor.update({ where: { id: executorId },
        data: { localMcp: [{ server: 't3-code', available: true, observedAt: capturedAt, serverVersion }] } })
      const releaseRequest = { ...request, repository: 'team/release', worktree: 'origin/release+hotfix' }
      await setVersion('2.0.0')
      const older = await nativeStart(world, launch, 'release-on-older-bridge', releaseRequest)
      assert.equal(await poll(older), null)
      assert.equal((await result(older))?.code, 't3_bridge_upgrade_required')
      await setVersion(STANDALONE_T3_BRIDGE_VERSION)
      const current = await nativeStart(world, launch, 'release-on-current-bridge', releaseRequest)
      assert.deepEqual((await poll(current))?.payload.standaloneT3Authority,
        { ...authority, ...release, baseRef: 'origin/release+hotfix' })
    } finally {
      await db.project.updateMany({ where: { id: projectId }, data: { teamId: null } })
      await world.cleanup()
      await db.$disconnect()
    }
  })
}
