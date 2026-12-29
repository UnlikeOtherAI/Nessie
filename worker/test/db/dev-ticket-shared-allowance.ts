import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { devT3ChoiceId, DevT3Error, type devT3Connection } from '@nessie/mcp-manage'
import { TicketPlacementCatalogueSchema, type DevMachinesInput } from '@nessie/schemas'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { runDevMachines } from '../../src/run/dev-machine-tools.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { planTicketLaunch } from '../../src/run/dev-ticket-placement.js'
import { startArgs, type TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { accountSample } from './dev-verified-host.js'

// Two independent T3 grants, one verified subscription. The peer's local
// monitor can be healthy even while its T3 server cannot be reached.
export async function checkSharedAllowance(ctx: BuiltinToolRuntimeContext, connect: typeof devT3Connection,
  source: TicketWorkspace, destination: TicketWorkspace, peerInstanceId: string, taskId: string, sessionId: string) {
  const { prisma } = ctx
  const saved = await prisma.executor.findMany({
    where: { id: { in: [source.machineId, destination.machineId] } },
    select: { id: true, monitorCiphertext: true, devMonitorCiphertext: true, monitorObservedAt: true,
      monitorRequestedUntil: true },
  })
  const write = async (host: TicketWorkspace, balance: number, key = 'same-seat', cpu = 10) => {
    const at = new Date()
    const capturedAt = at.toISOString()
    const { reading, data } = accountSample(host === source ? 't3-env-mac-a' : 't3-env-linux-b', at)
    const subscriptions = ['codex', 'claude'].map(provider => ({
      provider, sourceKey: provider === 'codex' ? provider : 'claudeAgent',
      accountKey: key, account: 'fixture@example.test', plan: null, status: 'ready', checkedAt: capturedAt,
      windows: [{ id: 'week', kind: 'weekly', remainingPercent: balance, resetsAt: null }],
    }))
    await prisma.executor.update({ where: { id: host.machineId }, data: {
      ...data([reading('codex', 75)]), monitorObservedAt: at, monitorRequestedUntil: null, lastSeenAt: at,
      monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
        capturedAt, cpu, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30, cores: 8,
        os: 'linux', processor: 'fixture', gpu: null, history: [], processes: [], diskUsedBytes: null,
        diskTotalBytes: null, uptimeSeconds: 20, subscriptions,
      }),
    } })
  }
  const routes = async () => [source, destination]
  const choice = (route: TicketWorkspace, instance: string) =>
    devT3ChoiceId({ ...route, encryption: 'dev-fixture' }, instance)
  const claude = (route: TicketWorkspace) => ({
    choiceId: choice(route, 'claudeAgent'), model: 'claude-sonnet-4-6', effort: 'high',
  })
  let calls = 0
  const offline: typeof devT3Connection = async (...args) => {
    if (args[3] === peerInstanceId) {
      calls++
      throw new DevT3Error('unreachable')
    }
    return connect(...args)
  }
  const status = async (filter: DevMachinesInput, list = routes) => {
    const output = await runDevMachines(ctx, offline, list, undefined, filter)
    const { machines } = TicketPlacementCatalogueSchema.parse(JSON.parse(output.outputPreview!))
    if (filter.machineId || filter.environmentId) assert.ok(!machines.some(m => m.id === destination.machineId))
    assert.doesNotMatch(output.outputPreview!, /same-seat|fixture@example/)
    const current = machines.find(m => m.id === source.machineId)?.environments.find(e => e.id === source.environmentId)
    return current?.workspaces?.[0]?.choices.find(c => c.choiceId === choice(source, 'codex'))?.allowance
  }
  try {
    await write(source, 75)
    await write(destination, 0)
    const focused = { environmentId: source.environmentId, t3ProjectId: 'proj-a', modelOffset: 0 }
    assert.equal(await status(focused), 'exhausted')
    assert.equal(await status({ machineId: source.machineId }), 'exhausted')
    assert.equal(calls, 0, 'no peer T3 access on a focused page')
    assert.equal(await status({}), 'exhausted')
    assert.ok(calls > 0)
    const peer = await prisma.executor.findUniqueOrThrow({ where: { id: destination.machineId } })
    assert.equal(peer.monitorRequestedUntil, null, 'no lease for a subscription-only observer')
    const input = startArgs.parse({
      taskId, environmentId: source.environmentId, t3ProjectId: 'proj-a', requestKey: randomUUID(),
      title: 'Check placement', message: 'Review', role: 'implementer', workspaceStrategy: { type: 'worktree' },
      modelSelection: { choiceId: choice(source, 'codex'), model: 'gpt-5', effort: 'medium', pinAccount: true },
      selectionReason: 'Use the same account.',
    })
    const local = { ...source, t3ProjectId: 'proj-a' }
    const restricted = startArgs.parse({ ...input, requireEnvironment: true,
      modelSelection: { ...input.modelSelection, pinAccount: undefined } })
    const priorCalls = calls
    await assert.rejects(planTicketLaunch(ctx, restricted, local, await routes(), offline, false), /exhausted/)
    assert.equal(calls, priorCalls, 'the peer can report exhaustion without being a placement candidate')
    await assert.rejects(planTicketLaunch(ctx, input, local, await routes(), offline, false), /exhausted/)
    await assert.rejects(planTicketLaunch(ctx, input, local, await routes(), offline, false, undefined, true),
      /exhausted/)
    await assert.rejects(runDevThread('dev_thread_configure', {
      sessionId, requestKey: randomUUID(), modelSelection: claude(source), selectionReason: 'Switch locally.',
    }, ctx, connect, routes), /No allowance remains/)
    const selected = await prisma.executor.findUniqueOrThrow({ where: { id: destination.machineId } })
    assert.equal(selected.monitorRequestedUntil, null, 'a pinned account and focused changes cannot refresh a peer')
    const peerId = { id: destination.machineId }
    await prisma.executor.update({ where: peerId, data: { devPausedAt: new Date() } })
    try {
      assert.equal(await status(focused), 'remaining', 'suspend the shared subscription with its Computer')
      const approved = await planTicketLaunch(ctx, restricted, local, await routes(), offline, false)
      assert.equal(approved.checked.modelSelection.instanceId, 'codex')
      assert.equal(calls, priorCalls)
    } finally {
      await prisma.executor.update({ where: peerId, data: { devPausedAt: selected.devPausedAt } })
    }
    const differentRepo = { ...destination, repository: { ...destination.repository, repositoryId: '4202' } }
    assert.equal(await status(focused, async () => [source, differentRepo]), 'remaining')
    const renamed = { ...destination, repository: { ...destination.repository, repository: 'Acme/App' } }
    assert.equal(await status(focused, async () => [source, renamed]), 'exhausted')
    await write(destination, 0, 'different-seat')
    assert.equal(await status(focused), 'remaining')
    // A required Computer changes load balancing only. Placement and
    // account admission must still apply when the chosen host is busy.
    await write(source, 75, 'same-seat', 96)
    await write(destination, 75, 'different-seat')
    const proposal = { ...restricted, modelSelection: { ...claude(source), options: [] } }
    const fresh = { ...ctx, runContext: undefined }
    await assert.rejects(planTicketLaunch(fresh, { ...proposal, requireEnvironment: undefined }, local,
      await routes(), connect, false), /prefer_available_computer/)
    const onSource = await planTicketLaunch(fresh, proposal, local, await routes(), connect, false)
    assert.equal(onSource.choice.choiceId, claude(source).choiceId)
    await prisma.devTicketPlacement.create({ data: {
      taskId, setByUserId: peer.pairingOwnerUserId!, pinnedMachineId: destination.machineId,
    } })
    try {
      await assert.rejects(planTicketLaunch(fresh, proposal, local, await routes(), connect, false), /pinned_elsewhere/)
    } finally {
      await prisma.devTicketPlacement.delete({ where: { taskId } })
    }
    // Cross-computer account balancing: when two Computers hold distinct Codex
    // accounts (e.g. 57% on a 200 plan vs 78% on a 500 plan) with equal load,
    // dev_machines ranks them across Computers and launch prefers the higher
    // remaining-allowance Computer (even without t3Allowances on Windows).
    const writeMonitorOnly = async (host: TicketWorkspace, balance: number, key: string) => {
      const at = new Date()
      const capturedAt = at.toISOString()
      const subscriptions = ['codex', 'claude'].map(provider => ({
        provider, sourceKey: `hashed-${provider}-${key}`,
        accountKey: key, account: 'fixture@example.test', plan: null, status: 'ready', checkedAt: capturedAt,
        windows: [{ id: 'week', kind: 'weekly', remainingPercent: balance, resetsAt: null }],
      }))
      await prisma.executor.update({ where: { id: host.machineId }, data: {
        devMonitorCiphertext: null, monitorObservedAt: at, monitorRequestedUntil: null, lastSeenAt: at,
        monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
          capturedAt, cpu: 10, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30, cores: 8,
          os: 'windows', processor: 'fixture', gpu: null, history: [], processes: [], diskUsedBytes: null,
          diskTotalBytes: null, uptimeSeconds: 20, subscriptions,
        }),
      } })
    }
    await writeMonitorOnly(source, 57, 'seat-200')
    await writeMonitorOnly(destination, 78, 'seat-500')
    const balancedReport = await runDevMachines(ctx, connect, routes, undefined, {})
    assert.doesNotMatch(balancedReport.outputPreview!, /seat-200|seat-500|fixture@example/)
    const balancedMachines = TicketPlacementCatalogueSchema.parse(JSON.parse(balancedReport.outputPreview!)).machines
    const sourceCodex = balancedMachines.find(m => m.id === source.machineId)?.environments[0]
      ?.workspaces?.[0]?.choices.find(c => c.choiceId === choice(source, 'codex'))
    const destCodex = balancedMachines.find(m => m.id === destination.machineId)?.environments[0]
      ?.workspaces?.[0]?.choices.find(c => c.choiceId === choice(destination, 'codex'))
    assert.equal(sourceCodex?.allowance, 'remaining')
    assert.equal(sourceCodex?.allowanceRank, 2)
    assert.equal(destCodex?.allowance, 'remaining')
    assert.equal(destCodex?.allowanceRank, 1)
    const codexProposal = startArgs.parse({
      ...input,
      requireEnvironment: undefined,
      modelSelection: { choiceId: choice(source, 'codex'), model: 'gpt-5', effort: 'medium' },
    })
    await assert.rejects(
      planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false),
      (error: Error) => {
        const parsed = JSON.parse(error.message)
        assert.equal(parsed.reason, 'prefer_available_computer')
        assert.equal(parsed.environmentId, destination.environmentId)
        return true
      },
    )
    const pinnedCodex = await planTicketLaunch(fresh, {
      ...codexProposal, requireEnvironment: true,
    }, local, await routes(), connect, false)
    assert.equal(pinnedCodex.choice.choiceId, choice(source, 'codex'))

    await write(source, 0)
    await write(destination, 75)
    await assert.rejects(runDevThread('dev_thread_move', {
      sessionId, requestKey: randomUUID(), environmentId: destination.environmentId, t3ProjectId: 'proj-b',
      modelSelection: claude(destination), selectionReason: 'Resume on Linux.',
    }, ctx, connect, routes), /No allowance remains/)
  } finally {
    for (const { id, ...data } of saved) await prisma.executor.update({ where: { id }, data })
  }
}
