import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import {
  DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Error, devT3ChoiceId, linkedThreadLog,
  projectMcpToolDescriptors, setAgentToolPolicyForRegistryEntry,
} from '@nessie/mcp-manage'
import { TicketPlacementCatalogueSchema } from '@nessie/schemas'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { followHandedOffSession } from '../../src/run/dev-ticket-handoff.js'
import { checkDevThreadRequest, claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { digest, type TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import { computerHeartbeat, createMockHost, type MockThread } from './dev-ticket-migration-host.js'
import { checkTransferSources } from './dev-ticket-transfer.js'
import { checkSharedAllowance } from './dev-ticket-shared-allowance.js'
import { checkPausedMove } from './dev-ticket-move-guards.js'
import { checkRecoveredPulls } from './dev-ticket-recovered-pulls.js'
import { checkGroupedStart } from './dev-t3-organize-checks.js'
import { checkArchivedImports } from './dev-ticket-imports.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { newTask, ticketWorkToolContext, type seedTicketWork } from './ticket-work-fixture.js'
type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Ctx = ReturnType<typeof ticketWorkToolContext>
async function createGrantedEnv(prisma: PrismaClient, seed: Seed, remoteEnvironmentId: string,
  platform: 'macos' | 'linux') {
  const platformFacts = platform === 'macos'
    ? { platform: { architecture: 'arm64', os: 'macos', osMajorVersion: 15 },
      sandboxBackend: 'virtualization_framework', supervisor: 'desktop' }
    : { platform: { architecture: 'x64', os: 'linux', osMajorVersion: 6 },
      sandboxBackend: 'firecracker', supervisor: 'service' }
  const machine = await prisma.executor.create({ data: {
    organizationId: seed.organizationId, pairingTeamId: seed.teamId, pairingOwnerUserId: seed.editorId,
    label: 'Host ' + remoteEnvironmentId, scopeKind: 'private', status: 'online', lastSeenAt: new Date(),
    devKind: 'team', platformFacts, profiles: ['workspace_sandbox'], devSettings: { maxSessions: 4 },
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    organizationId: seed.organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
    scopeType: 'user', scopeId: seed.editorId, installedBy: seed.editorId, lifecycleState: 'active',
  } })
  const env = await prisma.devEnvironment.create({ data: {
    organizationId: seed.organizationId, teamId: seed.teamId, instanceId: instance.id, remoteEnvironmentId,
  } })
  await bindFixtureDevHost(prisma, env.id, machine.id)
  await prisma.$transaction(tx => projectMcpToolDescriptors(tx, {
    organizationId: seed.organizationId, instance, descriptors: [DEV_T3_GRANT],
    classify: () => ({ requiresExplicitGrant: true, metadata: { devThreadGrant: true } }),
  }))
  const entry = await prisma.toolRegistryEntry.findFirstOrThrow({ where: { mcpInstanceId: instance.id } })
  await setAgentToolPolicyForRegistryEntry(prisma, {
    actorUserId: seed.editorId, actorTeamId: seed.teamId, agentId: seed.agentId,
    organizationId: seed.organizationId, toolRegistryEntryId: entry.id, enabled: true,
  })
  return { env, machine, instance }
}

/**
 * Verifies provider switching (`dev_thread_configure` + self-switch) and
 * cross-machine moves (`dev_thread_move` + `t3_thread_handoff`).
 */
export async function checkTicketMigration(seed: Seed, baseCtx: Ctx) {
  const { prisma } = baseCtx
  const encryption = 'dev-fixture'
  const task = await newTask(prisma, seed)
  const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId: seed.agentId } })
  const work = await prisma.agentTicketWork.create({ data: {
    organizationId: seed.organizationId, agentId: seed.agentId, projectId: seed.projectId,
    taskId: task.id, threadId: thread.id, status: 'active', triggerId: seed.triggerId,
  } })
  const run = await prisma.run.create({ data: {
    agentId: seed.agentId, threadId: thread.id, status: 'running', ticketWorkId: work.id, triggerId: seed.triggerId,
  } })
  const ctx = ticketWorkToolContext(prisma, seed, work)
  ctx.run.id = run.id
  ctx.executorCommandEncryptionSecret = encryption
  ctx.mcpSecrets = baseCtx.mcpSecrets
  ctx.resolvedBuiltinToolIds = new Set(['start', 'configure', 'move', 'group'].map(name => 'dev_thread_' + name))
  const envA = await createGrantedEnv(prisma, seed, 't3-env-mac-a', 'macos')
  const envB = await createGrantedEnv(prisma, seed, 't3-env-linux-b', 'linux')
  const heartbeat = await computerHeartbeat(prisma, [envA.machine.id, envB.machine.id])
  const repo = { repositoryId: '4201', repository: 'acme/app', host: 'github.com', provider: 'github' as const,
    publisher: 'ticket-bot', draft: true, base: 'main' }
  const routeOf = (env: typeof envA, isolation: 'stock' | 'dedicated_branch_only' = 'stock',
    providers: string[] = []): TicketWorkspace => ({
    organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
    environmentId: env.env.id, machineId: env.machine.id, t3ProjectId: '', revision: 'rev-1',
    providers, installed: ['node'], isolation, repository: repo,
  })
  const routes = async () => { await heartbeat(); return [routeOf(envA), routeOf(envB)] }
  let originBranchPushed = false
  const hostA = createMockHost({
    projectId: 'proj-a', groups: true, remoteUrl: 'git@github.com:acme/app.git',
    providers: [
      { instanceId: 'codex', driver: 'codex', models: [{ id: 'gpt-5', efforts: ['medium', 'high'] }] },
      { instanceId: 'claudeAgent', driver: 'claudeAgent',
        models: [{ id: 'claude-sonnet-4-6', efforts: ['high'] }, { id: 'fable' }] },
      { instanceId: 'antigravity', driver: 'antigravity', models: [{ id: 'gemini-4-neon' }] },
    ],
  })
  const hostB = createMockHost({
    projectId: 'proj-b', remoteUrl: 'git@github.com:acme/app.git', rejectOriginBranch: () => !originBranchPushed,
    groups: true, providers: [
      { instanceId: 'claudeAgent', driver: 'claudeAgent', models: [{ id: 'claude-sonnet-4-6', efforts: ['high'] }] },
      { instanceId: 'codex', driver: 'codex', models: [{ id: 'gpt-5', efforts: ['medium', 'high'] }] },
    ],
  })
  const connect = async (_db: unknown, _resolver: unknown, _org: string, instanceId: string) => {
    await heartbeat()
    if (instanceId === envA.instance.id) return { client: hostA.client, credentialDigest: 'cred-a' }
    if (instanceId === envB.instance.id) return { client: hostB.client, credentialDigest: 'cred-b' }
    throw new DevT3Error('unreachable')
  }
  const choiceId = (environmentId: string, provider: string) =>
    devT3ChoiceId({ environmentId, organizationId: seed.organizationId, teamId: seed.teamId, encryption }, provider)

  const catalogue = TicketPlacementCatalogueSchema.parse(
    JSON.parse((await runDevMachines(ctx, connect, routes)).outputPreview!),
  )
  const listedA = catalogue.machines.find(m => m.id === envA.machine.id)?.environments[0]
  const listedB = catalogue.machines.find(m => m.id === envB.machine.id)?.environments[0]
  assert.equal(listedA?.t3EnvironmentId, 't3-env-mac-a')
  assert.equal(listedB?.t3EnvironmentId, 't3-env-linux-b')

  // 2. Start on Machine A with codex/gpt-5; test dev_thread_configure guardrails & live switch.
  const started = await runDevThread('dev_thread_start', {
    taskId: task.id, environmentId: envA.env.id, t3ProjectId: 'proj-a', requestKey: randomUUID(),
    title: 'Implement migration', message: 'Build it.', role: 'implementer', workspaceStrategy: { type: 'worktree' },
    modelSelection: { choiceId: choiceId(envA.env.id, 'codex'), model: 'gpt-5', effort: 'medium' },
    selectionReason: 'Start on codex.',
  }, ctx, connect, routes)
  assert.ok('sessionId' in started && typeof started.sessionId === 'string')
  const sessionId = started.sessionId
  const threadA = [...hostA.threads.values()][0]!
  const followsGroup = await checkGroupedStart(prisma, seed.projectId, started, threadA)
  await assert.rejects(runDevThread('dev_thread_configure', {
    sessionId, requestKey: randomUUID(),
    modelSelection: { choiceId: choiceId(envA.env.id, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
    selectionReason: 'Busy switch',
  }, ctx, connect, routes), /Wait for the current T3 turn/)
  threadA.status = 'completed'
  threadA.activeRunId = null
  await checkArchivedImports(ctx, sessionId, threadA, hostB, connect, routes, encryption, envB.env.id)
  await assert.rejects(runDevThread('dev_thread_configure', {
    sessionId, requestKey: randomUUID(),
    modelSelection: { choiceId: choiceId(envA.env.id, 'claudeAgent'), model: 'fable' },
    selectionReason: 'No fable',
  }, ctx, connect, routes), /Fable is reserved/)
  await assert.rejects(runDevThread('dev_thread_configure', {
    sessionId, requestKey: randomUUID(),
    modelSelection: { choiceId: choiceId(envA.env.id, 'claudeAgent'), model: 'nonexistent' },
    selectionReason: 'Missing model',
  }, ctx, connect, routes), /model_unconfirmed/)
  const configured = await runDevThread('dev_thread_configure', {
    sessionId, requestKey: randomUUID(),
    modelSelection: { choiceId: choiceId(envA.env.id, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
    selectionReason: 'Switch to Claude on Machine A.',
  }, ctx, connect, routes)
  assert.equal((configured as { configured: { model: string } }).configured.model, 'claude-sonnet-4-6')
  assert.equal((await readWriter(prisma, sessionId))?.intent.provider, 'claudeAgent')
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).model, 'claude-sonnet-4-6')
  await runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(), message: 'Continue on Claude.' },
    ctx, connect, routes)

  // 3. Self-reconfigure via t3_thread_configure followed on read, send, and sweep; Fable & isolated escapes blocked.
  threadA.providerInstanceId = 'antigravity'
  threadA.model = 'gemini-4-neon'
  threadA.latestRunId = 'self-switch-run'
  threadA.items.push({ runId: 'self-switch-run', type: 'assistant_message', text: 'Switched myself to Neon.' })
  const afterSelfSwitch = await runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes)
  assert.ok('entries' in afterSelfSwitch && Array.isArray(afterSelfSwitch.entries))
  assert.equal((await readWriter(prisma, sessionId))?.intent.provider, 'antigravity')
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).model, 'gemini-4-neon')
  await runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(), message: 'Keep going on Neon.' },
    ctx, connect, routes)
  threadA.providerInstanceId = 'codex'
  threadA.model = 'gpt-5'
  threadA.latestRunId = 'sweep-switch-run'
  threadA.items.push({ runId: 'sweep-switch-run', type: 'assistant_message', text: 'Switched back to Codex.' })
  let woke = 0
  let lastNotice = ''
  const seam: TicketWorkSeam = {
    startTicketWork: async () => { throw new Error('unexpected') },
    wakeTicketWork: async (_tx, wake) => {
      woke++
      lastNotice = wake.event.described?.text ?? ''
      return { outcome: 'woken', workId: wake.workId }
    },
  }
  await checkDevThreadRequest(prisma, { id: sessionId, workId: work.id, triggerId: seed.triggerId,
    instanceId: envA.instance.id }, { resolve: async () => null }, seam, connect, routes, { ring: encryption })
  assert.equal(woke, 1)
  assert.equal((await readWriter(prisma, sessionId))?.intent.provider, 'codex')
  // Fable is never auto-adopted; isolated route refuses unallowlisted provider.
  threadA.model = 'fable'
  await assert.rejects(
    runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(), message: 'Blocked fable' },
      ctx, connect, routes),
    /workspace is not confirmed/)
  threadA.model = 'gpt-5'
  const isolatedRoute = { ...routeOf(envA, 'dedicated_branch_only', ['codex']), t3ProjectId: 'proj-a' }
  const savedIntent = (await readWriter(prisma, sessionId))!.intent
  await prisma.devTicketWriter.update({ where: { id: sessionId },
    data: { intent: { ...savedIntent, policy: digest(isolatedRoute) } as unknown as object } })
  threadA.providerInstanceId = 'claudeAgent'
  threadA.model = 'claude-sonnet-4-6'
  await assert.rejects(
    runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(), message: 'Blocked escape' },
      ctx, connect, async () => [isolatedRoute]),
    /workspace is not confirmed/)
  await assert.rejects(runDevThread('dev_thread_move', {
    sessionId, requestKey: randomUUID(), environmentId: envB.env.id, t3ProjectId: 'proj-b',
    modelSelection: { choiceId: choiceId(envB.env.id, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
    selectionReason: 'Isolated move blocked',
  }, ctx, connect, async () => [isolatedRoute, routeOf(envB)]), /Isolated ticket workspaces cannot be moved/)
  threadA.providerInstanceId = 'codex'
  threadA.model = 'gpt-5'
  await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { intent: savedIntent as unknown as object } })

  // 4. dev_thread_move (transfer mode): guards, PR preservation, idempotent replay, and moving to Machine B.
  const writerBeforeMove = (await readWriter(prisma, sessionId))!
  const expectedMarker = pullRequestMarker(writerBeforeMove)
  await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { prNumber: 42, prHead: 'a'.repeat(40) } })
  const moveReq = {
    sessionId, requestKey: randomUUID(), environmentId: envB.env.id, t3ProjectId: 'proj-b',
    modelSelection: { choiceId: choiceId(envB.env.id, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
    selectionReason: 'Need Claude on Linux.', message: 'Finish tests on Linux.',
  }
  Object.assign(threadA, { status: 'running', activeRunId: threadA.latestRunId })
  await assert.rejects(
    runDevThread('dev_thread_move', moveReq, ctx, connect, routes),
    /Wait for the current T3 turn on the source Computer/)
  Object.assign(threadA, { status: 'completed', activeRunId: null })
  await checkSharedAllowance(ctx, connect, routeOf(envA), routeOf(envB), envB.instance.id, task.id, sessionId,
    () => createGrantedEnv(prisma, seed, 't3-env-offline-c', 'linux'))
  await assert.rejects(runDevThread('dev_thread_move', moveReq, ctx, connect, routes), /commit and push/)
  assert.equal(threadA.archived, false)
  // Placement / platform / private-source guards.
  await prisma.devTicketPlacement.create({
    data: { taskId: task.id, pinnedMachineId: envA.machine.id, setByUserId: seed.editorId },
  })
  await assert.rejects(runDevThread('dev_thread_move', moveReq, ctx, connect, routes), /pinned_elsewhere/)
  await prisma.devTicketPlacement.delete({ where: { taskId: task.id } })
  await assert.rejects(runDevThread('dev_thread_move', { ...moveReq, platform: 'macos' }, ctx, connect, routes),
    /Required platform/)
  const privateCtx = { ...ctx, consumedSources: createConsumedSourceSink() }
  privateCtx.consumedSources.add({ scopeType: 'user', scopeId: seed.editorId })
  await assert.rejects(runDevThread('dev_thread_move', moveReq, privateCtx, connect, routes), /cannot be shared/)
  // Pushed branch succeeds, preserves sessionId + branch + PR + marker, archives A, replays idempotently.
  originBranchPushed = true
  const moved = await runDevThread('dev_thread_move', moveReq, ctx, connect, routes)
  followsGroup(moved, [...hostB.threads.values()][0]!)
  assert.equal((moved as { mode: string }).mode, 'transferred')
  assert.equal((moved as { sessionId: string }).sessionId, sessionId)
  assert.equal(threadA.archived, true)
  const writerOnB = (await readWriter(prisma, sessionId))!
  const linkOnB = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
  assert.equal(writerOnB.machineId, envB.machine.id)
  assert.equal(writerOnB.prNumber, 42)
  assert.equal(pullRequestMarker(writerOnB), expectedMarker)
  assert.equal(linkOnB.environmentId, envB.env.id)
  assert.equal(linkOnB.provider, 'claudeAgent')
  assert.equal(linkOnB.model, 'claude-sonnet-4-6')
  const launchCall = hostB.calls.find(c => c.tool === 't3_thread_launch')!
  assert.deepEqual(launchCall.args.workspaceStrategy, {
    type: 'worktree', branch: writerBeforeMove.branch, baseRef: 'origin/' + writerBeforeMove.branch, startFromOrigin: true,
  })
  assert.match(String(launchCall.args.message), /Do not mark the ticket Done\. The ticket agent checks settlement receipts/)
  assert.ok(String(launchCall.args.message).endsWith('\n' + expectedMarker))
  assert.deepEqual(await runDevThread('dev_thread_move', moveReq, ctx, connect, routes), moved)
  assert.equal(hostB.threads.size, 1)
  const threadB = [...hostB.threads.values()][0]!
  threadB.status = 'completed'
  threadB.activeRunId = null
  await runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(), message: 'Run suite on B.' },
    ctx, connect, routes)
  assert.ok(hostB.calls.some(c => c.tool === 't3_thread_send'))

  // 5. Self-handoff (`t3_thread_handoff`) automatic following via read + sweep, ambiguity fail-closed, & adopt mode.
  threadB.archived = true
  // An unrelated Computer cannot turn a plain archive into an unresolved handoff.
  const writerB = (await readWriter(prisma, sessionId))!
  const linkB = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
  const ownerA = async (user: string) => prisma.mcpServerInstance.update({ where: { id: envA.instance.id },
    data: { installedBy: user, scopeId: user } })
  await ownerA(seed.outsiderId)
  const archive = await followHandedOffSession({ db: prisma, writer: writerB, link: linkB,
    route: { ...routeOf(envB), t3ProjectId: 'proj-b' }, readRoutes: routes, resolver: ctx.mcpSecrets!.resolver,
    connect, encryption, triggerId: seed.triggerId, ownerUserId: null,
    unresolved: () => assert.fail('No verified copy or move receipt') })
  assert.equal(archive, null)
  await ownerA(seed.editorId)
  const handedA: MockThread = {
    threadId: 'handed-to-a-1', projectId: 'proj-a', branch: writerBeforeMove.branch, worktreePath: '/wt/handed-a-1',
    providerInstanceId: 'codex', model: 'gpt-5', options: [], status: 'completed',
    activeRunId: null, latestRunId: 'handoff-run-a', archived: false, settled: false,
    items: [
      { runId: 'handoff-run-a', type: 'assistant_message', text: 'Continued after handoff on A.' },
    ],
  }
  const duplicateA: MockThread = { ...handedA, threadId: 'handed-to-a-dup', worktreePath: '/wt/dup' }
  hostA.threads.set(handedA.threadId, handedA)
  hostA.threads.set(duplicateA.threadId, duplicateA)
  // Ambiguous (>1 live thread on branch) must fail closed and refuse rebind!
  await assert.rejects(
    runDevThread('dev_thread_send', { sessionId, requestKey: randomUUID(), message: 'Blocked ambiguous' },
      ctx, connect, routes),
    /retired/)
  assert.equal((await readWriter(prisma, sessionId))?.withdrawnAt, null)
  hostA.threads.delete(duplicateA.threadId)
  const inspect = () => runDevThread('dev_thread_read', { sessionId, imports: true }, ctx, connect, routes)
  assert.equal((await inspect() as { status: string }).status, 'unavailable')
  // Add a private human follow-up turn to confirm disclosure fence still holds on adopted thread.
  handedA.items.push({ runId: 'human-on-a', type: 'user_message', text: 'secret human note' },
    { runId: 'human-on-a', type: 'assistant_message', text: 'secret human reply' })
  handedA.latestRunId = 'human-on-a'
  const recovery = { taskId: task.id, requestKey: writerBeforeMove.requestKey, environmentId: envA.env.id,
    refresh: true }
  threadB.movedTo = { environmentId: 't3-env-mac-a', threadId: 'different-thread' }
  await assert.rejects(runDevThread('dev_thread_recover', recovery, ctx, connect, routes), /verify the destination/)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, threadB.threadId)
  threadB.movedTo.threadId = handedA.threadId
  handedA.pending = 2
  woke = 0
  const pollMoved = () => checkDevThreadRequest(prisma, { id: sessionId, workId: work.id, triggerId: seed.triggerId,
    instanceId: envB.instance.id }, { resolve: async () => null }, seam, connect, routes, { ring: encryption })
  const lastRun = threadB.latestRunId
  threadB.latestRunId = 'unrecorded-before-move'
  threadB.movedTo.threadId = 'missing-1'
  await pollMoved()
  await pollMoved()
  threadB.movedTo.threadId = 'missing-2'
  await pollMoved()
  assert.equal(woke, 2, 'distinct moves wake once each, even when the source has an unrecorded turn')
  threadB.latestRunId = lastRun
  threadB.movedTo.threadId = handedA.threadId
  woke = 0
  await pollMoved()
  await pollMoved()
  assert.equal(woke, 1, 'one import inspection wake, without closing an unresolved writer')
  const getLink = () => prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
  await linkedThreadLog(prisma, hostB.client, await getLink(), { limit: 10 }, null)
  assert.equal((await getLink()).state, 'closed')
  await reconcileWithdrawnWriter(prisma, sessionId, ctx.mcpSecrets!.resolver, connect, routes, undefined, encryption)
  assert.equal((await readWriter(prisma, sessionId))?.withdrawnAt, null, 'page refresh must not retire a moved writer')
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).state, 'idle')
  const busy = await inspect()
  assert.ok('candidates' in busy && busy.status === 'busy')
  assert.equal(busy.candidates[0]?.pending, 2)
  assert.ok(!JSON.stringify(busy).includes('secret human'))
  assert.match(JSON.stringify(busy), /Continued after handoff on A/)
  await assert.rejects(runDevThread('dev_thread_recover', { sessionId, importRef: busy.candidates[0]!.importRef },
    ctx, connect, routes), /Do not launch/)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, threadB.threadId)
  handedA.pending = 0
  const recovered = await runDevThread('dev_thread_recover', recovery, ctx, connect, routes)
  assert.ok('moved' in recovered && recovered.moved)
  const followedRead = await runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes)
  assert.ok('entries' in followedRead && Array.isArray(followedRead.entries))
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).environmentId, envA.env.id)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, 'handed-to-a-1')
  assert.ok(followedRead.entries.some(e => e.text.includes('Continued after handoff on A.')))
  assert.ok(!followedRead.entries.some(e => e.text.includes('secret human')))
  assert.match('notice' in followedRead ? String(followedRead.notice) : '', /Somebody wrote to this session/)

  // An offline source does not prove a handoff.
  hostA.setOffline(true)
  const handedB: MockThread = {
    threadId: 'handed-to-b-2', projectId: 'proj-b', branch: writerBeforeMove.branch, worktreePath: '/wt/handed-b-2',
    providerInstanceId: 'codex', model: 'gpt-5', options: [], status: 'completed',
    activeRunId: null, latestRunId: 'handoff-run-b', archived: false, settled: false,
    items: [{ runId: null, type: 'user_message', text: 'secret human note', creationSource: 'server' },
      { runId: 'handoff-run-b', type: 'assistant_message', text: 'Finished on B after handoff.' }],
  }
  hostB.threads.set(handedB.threadId, handedB)
  await assert.rejects(runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes))
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, handedA.threadId)
  hostA.setOffline(false)
  handedA.archived = true
  handedA.latestRunId = 'private-pre-move'
  handedA.items.push({ runId: handedA.latestRunId, type: 'user_message', text: 'private-pre-move' })
  handedB.items.unshift({ type: 'user_message', text: 'private-pre-move', runId: null, creationSource: 'server' })
  handedA.movedTo = { environmentId: 't3-env-linux-b', threadId: handedB.threadId }
  woke = 0
  await checkDevThreadRequest(prisma, { id: sessionId, workId: work.id, triggerId: seed.triggerId,
    instanceId: envA.instance.id }, { resolve: async () => null }, seam, connect, routes, { ring: encryption })
  assert.equal(woke, 1)
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).environmentId, envB.env.id)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, 'handed-to-b-2')

  const afterPrivate = await runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes)
  assert.doesNotMatch(JSON.stringify(afterPrivate), /secret human|private-pre-move|Finished on B after handoff/)
  // The selected destination is verified again before relinking, without a second launch.
  const preHandedA: MockThread = {
    threadId: 'pre-handed-a', projectId: 'proj-a', branch: writerBeforeMove.branch, worktreePath: '/wt/pre-handed-a',
    providerInstanceId: 'codex', model: 'gpt-5', options: [], status: 'completed',
    activeRunId: null, latestRunId: 'pre-run', archived: false, settled: false,
    items: [{ runId: 'pre-run', type: 'assistant_message', text: 'Landed on A.' }],
  }
  hostA.threads.set(preHandedA.threadId, preHandedA)
  const launchesBefore = hostA.calls.filter(c => c.tool === 't3_thread_launch').length
  handedB.archived = true
  handedB.movedTo = { environmentId: 't3-env-mac-a', threadId: preHandedA.threadId }
  const verified = await inspect()
  assert.ok('candidates' in verified && verified.status === 'verified')
  const relink = { sessionId, importRef: verified.candidates[0]!.importRef }
  preHandedA.worktreePath += '-changed'
  await assert.rejects(runDevThread('dev_thread_recover', relink, ctx, connect, routes), /Do not launch/)
  preHandedA.worktreePath = '/wt/pre-handed-a'
  const adopted = await runDevThread('dev_thread_recover', relink, ctx, connect, routes)
  assert.ok('moved' in adopted && adopted.moved)
  assert.equal(hostA.calls.filter(c => c.tool === 't3_thread_launch').length, launchesBefore)
  assert.equal(handedB.archived, true)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, 'pre-handed-a')
  assert.equal((await readWriter(prisma, sessionId))?.intent.importWatch, undefined)
  // T3 moved the session while Nessie was waiting for a send receipt. Its
  // delivery is unknown. Never replay it or grant visibility to the new turn.
  await prisma.task.update({ where: { id: task.id }, data: { status: 'review' } })
  // Make this source turn visible so it is specifically the missing receipt
  // that prevents the destination from inheriting its audience.
  const audience = { basis: [{ scopeType: 'project', scopeId: seed.projectId }], privateSources: [], delegationIds: [] }
  const ready = await prisma.devTicketTurn.updateMany({ where: { writerId: sessionId, runId: 'pre-run' },
    data: { receipt: { continued: true, audience } } })
  assert.equal(ready.count, 1)
  const lostKey = randomUUID()
  const sendCount = () => [...hostA.calls, ...hostB.calls].filter(c => c.tool === 't3_thread_send').length
  const beforeLoss = sendCount()
  await prisma.devTicketWriter.update({ where: { id: sessionId },
    data: { pendingTurn: lostKey, pendingDigest: 'd'.repeat(64) } })
  const reconcile = () => reconcileWithdrawnWriter(prisma, sessionId,
    ctx.mcpSecrets!.resolver, connect, routes, undefined, encryption)
  await reconcile()
  assert.equal((await readWriter(prisma, sessionId))?.pendingTurn, lostKey, 'an idle thread alone proves nothing')
  const destination: MockThread = {
    threadId: 'after-lost-send', projectId: 'proj-b', branch: writerBeforeMove.branch, worktreePath: '/wt/after-lost-send',
    providerInstanceId: 'codex', model: 'gpt-5', options: [], status: 'completed', pending: 1,
    activeRunId: null, latestRunId: 'recovered-run', archived: false, settled: false,
    items: [{ runId: 'recovered-run', type: 'assistant_message', text: 'private response after move' }],
  }
  hostB.threads.set(destination.threadId, destination)
  preHandedA.movedTo = { environmentId: 't3-env-linux-b', threadId: destination.threadId }
  await linkedThreadLog(prisma, hostA.client, await getLink(), { limit: 10 }, null)
  await reconcile()
  assert.equal((await readWriter(prisma, sessionId))?.pendingTurn, lostKey, 'a busy destination keeps the pending send')
  assert.equal((await readWriter(prisma, sessionId))?.withdrawnAt, null)
  destination.pending = 0
  hostB.setOffline(true)
  await reconcile()
  assert.equal((await readWriter(prisma, sessionId))?.pendingTurn, lostKey)
  hostB.setOffline(false)
  for (const phase of ['armed', 'dispatching']) {
    await prisma.devTicketWriter.update({ where: { id: sessionId },
      data: { feedbackState: { outbox: { phase, key: lostKey } }, feedbackClaim: randomUUID() } })
    await reconcile()
    const held = (await readWriter(prisma, sessionId))!
    assert.equal(held.pendingTurn, lostKey)
    assert.equal(held.sessionId, preHandedA.threadId)
  }
  await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { feedbackState: {} } })
  await checkPausedMove(prisma, work.id, sessionId, reconcile, lostKey)
  await reconcile()
  const rebound = (await readWriter(prisma, sessionId))!
  assert.equal(rebound.pendingTurn, null)
  assert.equal(rebound.sessionId, destination.threadId)
  assert.equal(rebound.intent.unconfirmedMoveRun, destination.latestRunId)
  const previous = await prisma.devTicketSessionHistory.findMany({
    where: { taskId: task.id, writerId: sessionId }, select: { sessionKey: true, parentKey: true } })
  assert.ok(previous.length >= 3)
  assert.ok(previous.some(child => child.parentKey && previous.some(parent =>
    parent.parentKey && parent.sessionKey === child.parentKey)), 'a second handoff keeps its earlier parent')
  const lost = await prisma.devTicketTurn.findUniqueOrThrow({
    where: { writerId_requestKey: { writerId: sessionId, requestKey: lostKey } } })
  assert.deepEqual(lost.receipt, { supersededByMove: true, delivery: 'unknown' })
  await reconcile()
  await assert.rejects(runDevThread('dev_thread_send', { sessionId, requestKey: lostKey,
    message: 'Do not duplicate.' }, ctx, connect, routes), /Do not replay/)
  assert.equal(sendCount(), beforeLoss)
  const [check] = await claimDevThreadChecks(prisma, new Date(), work.id)
  assert.equal(check?.id, sessionId)
  const beforeWake = woke
  await pollMoved()
  await pollMoved()
  assert.equal(woke, beforeWake + 1)
  assert.match(lastNotice, /moved before a send was confirmed.*Do not replay/)
  assert.doesNotMatch(lastNotice, /private response after move/)
  const readAfterLoss = await runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes)
  assert.doesNotMatch(JSON.stringify(readAfterLoss), /private response after move/)
  destination.archived = true
  hostA.setOffline(true)
  await linkedThreadLog(prisma, hostB.client, await getLink(), { limit: 10 }, null)
  await reconcileWithdrawnWriter(prisma, sessionId, ctx.mcpSecrets!.resolver, connect, routes, undefined, encryption)
  assert.ok((await readWriter(prisma, sessionId))?.releasedAt, 'unrelated offline Computer cannot hold a plain archive')
  hostA.setOffline(false)
  await checkTransferSources(ctx, seed, hostA, hostB, connect, routes, envA.env.id, envB.env.id, choiceId)
  await checkRecoveredPulls(ctx, seed, hostA, hostB, connect, routes, envA.env.id, choiceId(envA.env.id, 'codex'),
    heartbeat)
}
