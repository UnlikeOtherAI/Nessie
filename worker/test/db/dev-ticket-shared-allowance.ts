import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { devT3ChoiceId, DevT3Client, DevT3Error, type devT3Connection } from '@nessie/mcp-manage'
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
  source: TicketWorkspace, destination: TicketWorkspace, peerInstanceId: string, taskId: string, sessionId: string,
  createExtraPeer?: () => Promise<{ env: { id: string }; machine: { id: string }; instance: { id: string } }>) {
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
      windows: [{ id: provider === 'codex' ? 'codex:secondary' : 'seven_day',
        kind: 'weekly', remainingPercent: balance, resetsAt: null }],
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
    // Machine pinning (unpublished local-only prior writer) also retains peer shared-quota exhaustion.
    await assert.rejects(planTicketLaunch(ctx, { ...restricted, requireEnvironment: undefined }, local,
      await routes(), offline, false, undefined, false, true), /exhausted/)
    assert.equal(calls, priorCalls, 'pinMachine reads shared peer quota without probing peer T3')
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
    const pinnedOnSource = await planTicketLaunch(fresh, { ...proposal, requireEnvironment: undefined }, local,
      await routes(), connect, false, undefined, false, true)
    assert.equal(pinnedOnSource.choice.choiceId, claude(source).choiceId)
    await prisma.devTicketPlacement.create({ data: {
      taskId, setByUserId: peer.pairingOwnerUserId!, pinnedMachineId: destination.machineId,
    } })
    try {
      await assert.rejects(planTicketLaunch(fresh, proposal, local, await routes(), connect, false), /pinned_elsewhere/)
    } finally {
      await prisma.devTicketPlacement.delete({ where: { taskId } })
    }
    // Cross-computer account balancing on Windows service hosts (`t3SessionsServiceOnly: true`):
    // two Computers hold distinct Codex workspaces under the same email (57% on 200 vs 78% on 500)
    // and extra non-general windows (e.g. model-specific/individual 0%) must not mask healthy
    // general rolling windows. Verify cross-Computer ranking, unequal-load protection (B2),
    // and monitor-only 0% exhaustion enforcement (H1).
    const writeMonitorOnly = async (
      host: TicketWorkspace,
      balance: number,
      workspaceKey: string,
      cpu = 10,
      serviceOnly = true,
    ) => {
      const at = new Date()
      const capturedAt = at.toISOString()
      const subscriptions = ['codex', 'claude'].map(provider => ({
        provider, sourceKey: `hashed-${provider}-${workspaceKey}`,
        accountKey: 'shared-email-hash', workspaceKey,
        account: 'fixture@example.test', plan: null, status: 'ready', checkedAt: capturedAt,
        windows: [
          { id: provider === 'codex' ? 'codex:secondary' : 'seven_day',
            kind: 'weekly', remainingPercent: balance, resetsAt: null },
          // Extra non-general bucket at 0% must not override the general rolling window.
          { id: provider === 'codex' ? 'extra:primary' : 'model:special', kind: 'other',
            label: 'extra', remainingPercent: 0, resetsAt: null },
          { id: provider === 'codex' ? 'codex:individual' : 'monthly_spend', kind: 'monthly',
            remainingPercent: 0, resetsAt: null },
        ],
      }))
      await prisma.executor.update({ where: { id: host.machineId }, data: {
        devMonitorCiphertext: null, monitorObservedAt: at, monitorRequestedUntil: null, lastSeenAt: at,
        t3SessionsServiceOnly: serviceOnly,
        monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
          capturedAt, cpu, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30, cores: 8,
          os: 'windows', processor: 'fixture', gpu: null, history: [], processes: [], diskUsedBytes: null,
          diskTotalBytes: null, uptimeSeconds: 20, subscriptions,
        }),
      } })
    }
    try {
      await writeMonitorOnly(source, 57, 'ws-200', 10, true)
      await writeMonitorOnly(destination, 78, 'ws-500', 40, true)
      const balancedReport = await runDevMachines(ctx, connect, routes, undefined, {})
      assert.doesNotMatch(balancedReport.outputPreview!, /ws-200|ws-500|shared-email-hash|fixture@example/)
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
      // Even though source has lower CPU (10% vs 40%), launching on 57% redirects to 78% destination.
      await assert.rejects(
        planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false),
        (error: Error) => {
          const parsed = JSON.parse(error.message)
          assert.equal(parsed.reason, 'prefer_available_computer')
          assert.equal(parsed.environmentId, destination.environmentId)
          return true
        },
      )
      // Reverse direction (B2): launching on 78% destination (higher CPU 40%) must NOT be pulled
      // back to lighter 57% source (CPU 10%) while destination is unsaturated.
      const destLocal = { ...destination, t3ProjectId: 'proj-b' }
      const destProposal = startArgs.parse({
        ...input,
        environmentId: destination.environmentId,
        t3ProjectId: 'proj-b',
        requireEnvironment: undefined,
        modelSelection: { choiceId: choice(destination, 'codex'), model: 'gpt-5', effort: 'medium' },
      })
      const stayedOnHealthier = await planTicketLaunch(fresh, destProposal, destLocal, await routes(), connect, false)
      assert.equal(stayedOnHealthier.choice.choiceId, choice(destination, 'codex'))
      // Both Computers saturated (pressure === 2): lighter CPU on 57% source still must not pull
      // work off 78% destination.
      await writeMonitorOnly(source, 57, 'ws-200', 91, true)
      await writeMonitorOnly(destination, 78, 'ws-500', 96, true)
      const stayedBothSaturated = await planTicketLaunch(fresh, destProposal, destLocal, await routes(), connect, false)
      assert.equal(stayedBothSaturated.choice.choiceId, choice(destination, 'codex'))
      // Unknown chosen account must not be pulled onto a nearly-empty 1% peer on load alone.
      await writeMonitorOnly(source, 1, 'ws-200', 10, true)
      await prisma.executor.update({ where: { id: destination.machineId }, data: {
        monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
          capturedAt: new Date().toISOString(), cpu: 40, memoryUsedBytes: 2 ** 30,
          memoryTotalBytes: 16 * 2 ** 30, cores: 8, os: 'windows', processor: 'fixture',
          gpu: null, history: [], processes: [], diskUsedBytes: null, diskTotalBytes: null,
          uptimeSeconds: 20, subscriptions: [],
        }),
        monitorObservedAt: new Date(),
      } })
      const stayedOver1Pct = await planTicketLaunch(fresh, destProposal, destLocal, await routes(), connect, false)
      assert.equal(stayedOver1Pct.choice.choiceId, choice(destination, 'codex'))
      await writeMonitorOnly(source, 57, 'ws-200', 10, true)
      await writeMonitorOnly(destination, 78, 'ws-500', 40, true)
      if (createExtraPeer) {
        const extra = await createExtraPeer()
        try {
          const offlineRoute: TicketWorkspace = {
            ...destination, environmentId: extra.env.id, machineId: extra.machine.id, t3ProjectId: '',
          }
          await writeMonitorOnly(source, 57, 'ws-200', 10, true)
          await writeMonitorOnly(destination, 85, 'ws-500', 40, true)
          await writeMonitorOnly(offlineRoute, 78, 'ws-offline', 20, true)
          const failingClient = new DevT3Client(async () => {
            throw new DevT3Error('peer_offline')
          }, async () => {})
          const withOfflinePeer: typeof devT3Connection = async (...args) =>
            args[3] === extra.instance.id
              ? { client: failingClient, credentialDigest: 'cred-offline' }
              : connect(...args)
          await assert.rejects(
            planTicketLaunch(fresh, codexProposal, local, [source, destination, offlineRoute], withOfflinePeer, false),
            (error: Error) => {
              const parsed = JSON.parse(error.message)
              assert.equal(parsed.reason, 'prefer_available_computer')
              assert.equal(parsed.environmentId, destination.environmentId)
              return true
            },
          )
        } finally {
          await prisma.devEnvironment.deleteMany({ where: { id: extra.env.id } })
          await prisma.executor.update({
            where: { id: extra.machine.id }, data: { removedAt: new Date(), status: 'revoked' },
          })
          await writeMonitorOnly(destination, 78, 'ws-500', 40, true)
        }
      }
      const pinnedCodex = await planTicketLaunch(fresh, {
        ...codexProposal, requireEnvironment: true,
      }, local, await routes(), connect, false)
      assert.equal(pinnedCodex.choice.choiceId, choice(source, 'codex'))
      // Monitor-only 0% account must be refused (H1), even with hashed sourceKey and requireEnvironment.
      await writeMonitorOnly(source, 0, 'ws-200', 10, true)
      await assert.rejects(
        planTicketLaunch(fresh, { ...codexProposal, requireEnvironment: true }, local, await routes(), connect, false),
        /exhausted/,
      )
      // Without requireEnvironment/workUnitId, an exhausted 0% account redirects to a measured
      // peer Computer with proven non-exhausted allowance instead of dead-ending.
      await assert.rejects(
        planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false),
        (error: Error) => {
          const parsed = JSON.parse(error.message)
          assert.equal(parsed.reason, 'prefer_available_computer')
          assert.equal(parsed.environmentId, destination.environmentId)
          return true
        },
      )
      // Workflow work units keep local exhaustion refusal (never reroute choices externally).
      await assert.rejects(
        planTicketLaunch(fresh, { ...codexProposal, workUnitId: randomUUID() }, local, await routes(), connect, false),
        /exhausted/,
      )
      // When a local alternative on the chosen Computer has remaining allowance (e.g. Claude),
      // automatic local fallback runs first before peer redirection.
      const atMixed = new Date()
      await prisma.executor.update({ where: { id: source.machineId }, data: {
        monitorObservedAt: atMixed,
        monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
          capturedAt: atMixed.toISOString(), cpu: 10, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30,
          cores: 8, os: 'windows', processor: 'fixture', gpu: null, history: [], processes: [],
          diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 20,
          subscriptions: [
            {
              provider: 'codex', sourceKey: 'hashed-codex-ws-200', accountKey: 'shared-email-hash',
              workspaceKey: 'ws-200', account: 'fixture@example.test', plan: null, status: 'ready',
              checkedAt: atMixed.toISOString(),
              windows: [{ id: 'codex:secondary', kind: 'weekly', remainingPercent: 0, resetsAt: null }],
            },
            {
              provider: 'claude', sourceKey: 'hashed-claude-ws-200', accountKey: 'shared-email-hash',
              workspaceKey: 'ws-200', account: 'fixture@example.test', plan: null, status: 'ready',
              checkedAt: atMixed.toISOString(),
              windows: [{ id: 'seven_day', kind: 'weekly', remainingPercent: 75, resetsAt: null }],
            },
          ],
        }),
      } })
      const localAlt = await planTicketLaunch(fresh, {
        ...codexProposal, alternatives: [{ ...claude(source), options: [] }],
      }, local, await routes(), connect, false)
      assert.equal(localAlt.choice.choiceId, claude(source).choiceId)
      assert.deepEqual(localAlt.exhausted, [choice(source, 'codex')])
      // Exhausted 0% must NEVER redirect to a peer whose allowance is unknown or also 0%.
      await writeMonitorOnly(source, 0, 'ws-200', 10, true)
      await writeMonitorOnly(destination, 0, 'ws-500', 40, true)
      await assert.rejects(
        planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false),
        /exhausted/,
      )
      await prisma.executor.update({ where: { id: destination.machineId }, data: {
        monitorObservedAt: new Date(),
        monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
          capturedAt: new Date().toISOString(), cpu: 5, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30,
          cores: 8, os: 'windows', processor: 'fixture', gpu: null, history: [], processes: [],
          diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 20, subscriptions: [],
        }),
      } })
      await assert.rejects(
        planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false),
        /exhausted/,
      )
      await writeMonitorOnly(destination, 78, 'ws-500', 40, true)
      // A non-service-only peer whose monitor lease expired or whose dev T3 count is missing
      // must NEVER hijack a launch via prefer_available_computer (prevents stale slots_full traps).
      await prisma.executor.update({ where: { id: source.machineId }, data: { t3SessionsServiceOnly: false } })
      await write(source, 57, 'same-seat', 40)
      await writeMonitorOnly(destination, 85, 'ws-500', 10, false)
      const stayedMissingBridge = await planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false)
      assert.equal(stayedMissingBridge.choice.choiceId, choice(source, 'codex'))

      const staleAt = new Date(Date.now() - 60_000)
      const staleCapturedAt = staleAt.toISOString()
      await prisma.executor.update({
        where: { id: destination.machineId },
        data: {
          t3SessionsServiceOnly: false,
          monitorObservedAt: staleAt,
          monitorRequestedUntil: null,
          monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
            capturedAt: staleCapturedAt, cpu: 10, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30,
            cores: 8, os: 'windows', processor: 'fixture', gpu: null, history: [], processes: [],
            diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 20, subscriptions: [],
          }),
          devMonitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
            capturedAt: staleCapturedAt, activeT3Sessions: 11, toolchain: {}, t3Allowances: [],
          }),
        },
      })
      await write(source, 57, 'same-seat', 95)
      const stayedStalePeer = await planTicketLaunch(fresh, codexProposal, local, await routes(), connect, false)
      assert.equal(stayedStalePeer.choice.choiceId, choice(source, 'codex'))
    } finally {
      await prisma.executor.updateMany({
        where: { id: { in: [source.machineId, destination.machineId] } },
        data: { t3SessionsServiceOnly: false },
      })
    }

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
