import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import {
  DEV_T3_CATALOG_ID, DEV_T3_GRANT, DevT3Client, DevT3Error, devT3ChoiceId,
  projectMcpToolDescriptors, setAgentToolPolicyForRegistryEntry,
} from '@nessie/mcp-manage'
import { TicketPlacementCatalogueSchema } from '@nessie/schemas'
import { checkDevThreadRequest } from '../../src/control/dev-thread-requests.js'
import type { TicketWorkSeam } from '../../src/control/ticket-work-seam.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { digest, type TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import { pullRequestMarker, readWriter } from '../../src/run/dev-ticket-writer.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { newTask, ticketWorkToolContext, type seedTicketWork } from './ticket-work-fixture.js'

type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Ctx = ReturnType<typeof ticketWorkToolContext>
type ProviderSpec = { instanceId: string; driver: string; models: { id: string; efforts?: string[] }[] }
type MockThread = {
  movedTo?: { environmentId: string; threadId: string }
  threadId: string; projectId: string; branch: string; worktreePath: string; providerInstanceId: string; model: string
  options: { id: string; value: string | boolean }[]; status: 'running' | 'completed' | 'idle'
  activeRunId: string | null; latestRunId: string | null; archived: boolean; settled: boolean; readOnly?: true
  items: Array<{ runId: string; type: string; text: string }>
}

function createMockHost(spec: {
  projectId: string; remoteUrl: string; providers: ProviderSpec[]; rejectOriginBranch?: () => boolean
}) {
  const threads = new Map<string, MockThread>()
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = []
  let seq = 0
  let offline = false
  const client = new DevT3Client(async (tool, args) => {
    calls.push({ tool, args })
    if (offline) throw new Error('Host unreachable')
    const ok = (structuredContent: Record<string, unknown>) => ({ isError: false, content: [], structuredContent })
    const err = (code: string, message = code) => ({ isError: true, content: [], structuredContent: { code, message } })
    const at = new Date().toISOString()
    if (tool === 't3_project_list') return ok({ projects: [{ id: spec.projectId, title: 'App' }], nextCursor: null })
    if (tool === 't3_project_read') {
      if (args.projectId !== spec.projectId) return err('invalid_request', 'The project was not found.')
      return ok({ id: spec.projectId,
        repositoryIdentity: { locator: { source: 'git-remote', remoteUrl: spec.remoteUrl } } })
    }
    if (tool === 'orchestrator_capabilities') {
      return ok({ providers: spec.providers.map(p => ({
        providerInstanceId: p.instanceId, driverKind: p.driver, canRunChildTask: true, constraints: [],
        models: p.models.map(m => ({ id: m.id,
          ...(m.efforts ? { options: [{ id: 'effort', values: m.efforts }] } : {}) })),
      })) })
    }
    if (tool === 't3_thread_list') {
      return ok({ projectId: spec.projectId, nextCursor: null, threads: [...threads.values()]
        .filter(t => !t.archived && (args.settled !== false || !t.settled))
        .map(t => ({ threadId: t.threadId, title: 'Ticket', projectId: t.projectId })) })
    }
    if (tool === 't3_thread_launch') {
      const ws = args.workspaceStrategy as { type: string; baseRef?: string; branch: string; startFromOrigin?: boolean }
      if (ws.baseRef?.startsWith('origin/nessie/') && spec.rejectOriginBranch?.()) {
        return err('invalid_request', 'Missing branch')
      }
      const sel = args.modelSelection as {
        instanceId: string; model: string; options?: { id: string; value: string | boolean }[]
      }
      const threadId = 'thread-' + (++seq)
      const runId = 'run-' + seq
      const created: MockThread = {
        threadId, projectId: spec.projectId, branch: ws.branch, worktreePath: '/wt/' + threadId,
        providerInstanceId: sel.instanceId, model: sel.model, options: sel.options ?? [],
        status: 'running', activeRunId: runId, latestRunId: runId, archived: false, settled: false,
        items: [{ runId, type: 'assistant_message', text: 'started-' + threadId }],
      }
      threads.set(threadId, created)
      return ok({ threadId, projectId: spec.projectId, runId, status: 'running', modelSelection: sel,
        link: `t3-thread://v2/env/${threadId}` })
    }
    const threadId = String(args.threadId ?? '')
    const t = threads.get(threadId)
    if (!t) return err('thread_not_found', 'Missing thread')
    if (tool === 't3_thread_read') {
      const after = typeof args.afterPosition === 'number' ? args.afterPosition : -1
      const items = t.items.map((item, position) => ({
        itemId: t.threadId + ':' + position, runId: item.runId, sourceThreadId: t.threadId,
        visibility: 'local', position, type: item.type, status: 'completed', title: null,
        text: item.text, textTruncated: false, updatedAt: at,
      })).filter(item => item.position > after)
      const runIds = [...new Set(t.items.map(item => item.runId))]
      if (t.latestRunId && !runIds.includes(t.latestRunId)) runIds.push(t.latestRunId)
      return ok({
        thread: { threadId: t.threadId, projectId: t.projectId, title: 'Ticket', status: t.status,
          movedTo: t.movedTo, archived: t.archived, settled: t.settled, pendingRequestCount: 0,
          ...(t.readOnly ? { readOnly: true } : {}),
          branch: t.branch, worktreePath: t.worktreePath, latestRunId: t.latestRunId, activeRunId: t.activeRunId,
          providerInstanceId: t.providerInstanceId, model: t.model, updatedAt: at,
          link: `t3-thread://v2/env/${t.threadId}` },
        recentRuns: runIds.map(runId => ({ runId, startedAt: at,
          status: t.activeRunId === runId ? 'running' : 'completed',
          providerInstanceId: t.providerInstanceId, model: t.model })),
        items, nextPosition: t.items.length ? t.items.length - 1 : null, hasMore: false,
      })
    }
    if (tool === 't3_thread_configure') {
      const sel = args.modelSelection as {
        instanceId: string; model: string; options?: Record<string, string | boolean>
      } | undefined
      if (sel) {
        t.providerInstanceId = sel.instanceId
        t.model = sel.model
        t.options = sel.options ? Object.entries(sel.options).map(([id, value]) => ({ id, value })) : []
      }
      return ok({ threadId: t.threadId,
        modelSelection: { instanceId: t.providerInstanceId, model: t.model, options: t.options } })
    }
    if (tool === 't3_thread_send') {
      const runId = 'sent-' + (++seq)
      t.latestRunId = runId
      t.activeRunId = null
      t.status = 'completed'
      t.items.push({ runId, type: 'assistant_message', text: 'reply:' + String(args.message).slice(0, 40) })
      return ok({ threadId: t.threadId, runId, messageId: 'msg-' + seq, status: 'completed', delivery: 'started' })
    }
    if (tool === 't3_thread_organize') {
      if (args.action === 'archive') t.archived = true
      return ok({ sequence: ++seq })
    }
    if (tool === 't3_thread_interrupt') {
      t.activeRunId = null
      t.status = 'completed'
      return ok({ threadId: t.threadId, runId: t.latestRunId, status: 'completed' })
    }
    throw new Error('Unexpected mock tool: ' + tool)
  }, async () => {})
  return { client, threads, calls, setOffline: (value: boolean) => { offline = value } }
}

async function createGrantedEnv(
  prisma: PrismaClient, seed: Seed, remoteEnvironmentId: string, platform: 'macos' | 'linux',
) {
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
  ctx.resolvedBuiltinToolIds = new Set(['dev_thread_start', 'dev_thread_configure', 'dev_thread_move'])

  const envA = await createGrantedEnv(prisma, seed, 't3-env-mac-a', 'macos')
  const envB = await createGrantedEnv(prisma, seed, 't3-env-linux-b', 'linux')
  const repo = { repositoryId: '4201', repository: 'acme/app', host: 'github.com', provider: 'github' as const,
    publisher: 'ticket-bot', draft: true, base: 'main' }
  const routeOf = (env: typeof envA, isolation: 'stock' | 'dedicated_branch_only' = 'stock',
    providers: string[] = []): TicketWorkspace => ({
    organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
    environmentId: env.env.id, machineId: env.machine.id, t3ProjectId: '', revision: 'rev-1',
    providers, installed: ['node'], isolation, repository: repo,
  })
  const routes = async () => [routeOf(envA), routeOf(envB)]
  let originBranchPushed = false
  const hostA = createMockHost({
    projectId: 'proj-a', remoteUrl: 'git@github.com:acme/app.git',
    providers: [
      { instanceId: 'codex', driver: 'codex', models: [{ id: 'gpt-5', efforts: ['medium', 'high'] }] },
      { instanceId: 'claudeAgent', driver: 'claudeAgent',
        models: [{ id: 'claude-sonnet-4-6', efforts: ['high'] }, { id: 'fable' }] },
      { instanceId: 'antigravity', driver: 'antigravity', models: [{ id: 'gemini-4-neon' }] },
    ],
  })
  const hostB = createMockHost({
    projectId: 'proj-b', remoteUrl: 'git@github.com:acme/app.git', rejectOriginBranch: () => !originBranchPushed,
    providers: [
      { instanceId: 'claudeAgent', driver: 'claudeAgent', models: [{ id: 'claude-sonnet-4-6', efforts: ['high'] }] },
      { instanceId: 'codex', driver: 'codex', models: [{ id: 'gpt-5' }] },
    ],
  })
  const connect = async (_db: unknown, _resolver: unknown, _org: string, instanceId: string) => {
    if (instanceId === envA.instance.id) return { client: hostA.client, credentialDigest: 'cred-a' }
    if (instanceId === envB.instance.id) return { client: hostB.client, credentialDigest: 'cred-b' }
    throw new DevT3Error('unreachable')
  }
  const choiceId = (environmentId: string, provider: string) =>
    devT3ChoiceId({ environmentId, organizationId: seed.organizationId, teamId: seed.teamId, encryption }, provider)

  // 1. dev_machines surfaces t3EnvironmentId alongside per-machine model catalogues.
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
  await assert.rejects(runDevThread('dev_thread_configure', {
    sessionId, requestKey: randomUUID(),
    modelSelection: { choiceId: choiceId(envA.env.id, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
    selectionReason: 'Busy switch',
  }, ctx, connect, routes), /Wait for the current T3 turn/)
  threadA.status = 'completed'
  threadA.activeRunId = null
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
  // Sweep follows self-reconfigure too.
  threadA.providerInstanceId = 'codex'
  threadA.model = 'gpt-5'
  threadA.latestRunId = 'sweep-switch-run'
  threadA.items.push({ runId: 'sweep-switch-run', type: 'assistant_message', text: 'Switched back to Codex.' })
  let woke = 0
  const seam: TicketWorkSeam = {
    startTicketWork: async () => { throw new Error('unexpected') },
    wakeTicketWork: async (_tx, wake) => { woke++; return { outcome: 'woken', workId: wake.workId } },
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
  // Restore stock route & provider.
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
  // Busy source refused.
  threadA.status = 'running'
  threadA.activeRunId = threadA.latestRunId
  await assert.rejects(
    runDevThread('dev_thread_move', moveReq, ctx, connect, routes),
    /Wait for the current T3 turn on the source Computer/)
  threadA.status = 'completed'
  threadA.activeRunId = null
  // Unpushed branch refused without archiving source.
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
    type: 'worktree', baseRef: 'origin/' + writerBeforeMove.branch,
    branch: writerBeforeMove.branch, startFromOrigin: true,
  })
  assert.ok(String(launchCall.args.message).includes(expectedMarker))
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
  // Clear withdrawnAt caused by retired check above and remove duplicate so unique handoff succeeds.
  await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { withdrawnAt: null } })
  hostA.threads.delete(duplicateA.threadId)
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
  const recovered = await runDevThread('dev_thread_recover', recovery, ctx, connect, routes)
  assert.ok('moved' in recovered && recovered.moved)
  const followedRead = await runDevThread('dev_thread_read', { sessionId }, ctx, connect, routes)
  assert.ok('entries' in followedRead && Array.isArray(followedRead.entries))
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).environmentId, envA.env.id)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, 'handed-to-a-1')
  assert.ok(followedRead.entries.some(e => e.text.includes('Continued after handoff on A.')))
  assert.ok(!followedRead.entries.some(e => e.text.includes('secret human')))
  assert.match('notice' in followedRead ? String(followedRead.notice) : '', /Somebody wrote to this session/)

  // Sweep also follows a handoff even when the source machine goes offline!
  hostA.setOffline(true)
  const handedB: MockThread = {
    threadId: 'handed-to-b-2', projectId: 'proj-b', branch: writerBeforeMove.branch, worktreePath: '/wt/handed-b-2',
    providerInstanceId: 'codex', model: 'gpt-5', options: [], status: 'completed',
    activeRunId: null, latestRunId: 'handoff-run-b', archived: false, settled: false,
    items: [{ runId: 'handoff-run-b', type: 'assistant_message', text: 'Finished on B after handoff.' }],
  }
  hostB.threads.set(handedB.threadId, handedB)
  woke = 0
  await checkDevThreadRequest(prisma, { id: sessionId, workId: work.id, triggerId: seed.triggerId,
    instanceId: envA.instance.id }, { resolve: async () => null }, seam, connect, routes, { ring: encryption })
  assert.equal(woke, 1)
  assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).environmentId, envB.env.id)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, 'handed-to-b-2')

  // dev_thread_move adopt mode: adopts already handed-off thread on A and switches codex -> claudeAgent.
  hostA.setOffline(false)
  handedA.archived = true
  const preHandedA: MockThread = {
    threadId: 'pre-handed-a', projectId: 'proj-a', branch: writerBeforeMove.branch, worktreePath: '/wt/pre-handed-a',
    providerInstanceId: 'codex', model: 'gpt-5', options: [], status: 'completed',
    activeRunId: null, latestRunId: 'pre-run', archived: false, settled: false,
    items: [{ runId: 'pre-run', type: 'assistant_message', text: 'Landed on A.' }],
  }
  hostA.threads.set(preHandedA.threadId, preHandedA)
  const launchesBefore = hostA.calls.filter(c => c.tool === 't3_thread_launch').length
  const adopted = await runDevThread('dev_thread_move', {
    sessionId, requestKey: randomUUID(), environmentId: envA.env.id, t3ProjectId: 'proj-a',
    modelSelection: { choiceId: choiceId(envA.env.id, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high' },
    selectionReason: 'Adopt handed-off thread and switch to Claude.',
  }, ctx, connect, routes)
  assert.equal((adopted as { mode: string }).mode, 'adopted')
  assert.equal(hostA.calls.filter(c => c.tool === 't3_thread_launch').length, launchesBefore)
  assert.equal(preHandedA.providerInstanceId, 'claudeAgent')
  assert.equal(preHandedA.model, 'claude-sonnet-4-6')
  assert.equal(handedB.archived, true)
  assert.equal((await readWriter(prisma, sessionId))?.sessionId, 'pre-handed-a')
}
