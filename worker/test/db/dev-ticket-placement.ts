import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { devT3ChoiceId, DevT3Client } from '@nessie/mcp-manage'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { planTicketLaunch, pressure, exhausted } from '../../src/run/dev-ticket-placement.js'
import { accountDecision, describeAllowances, type AccountReadings } from '../../src/run/dev-ticket-accounts.js'
import { startArgs, type TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

export async function checkPlacement(ctx: BuiltinToolRuntimeContext, route: TicketWorkspace, args: unknown) {
  const { prisma } = ctx
  const at = new Date()
  const capturedAt = at.toISOString()
  const shared = { sourceKey: 'first', shared: 'team-key', provider: 'claude', remainingPercent: 0,
    subscriptionsIncomplete: false, checkedAt: capturedAt }
  const peer = { ...shared, remainingPercent: 99 }
  assert.ok(exhausted('claudeAgent', 'first', [shared]))
  assert.ok(exhausted('claudeAgent', 'first', [peer], [peer, shared]))
  assert.ok(!exhausted('claudeAgent', 'first', [peer], [{ ...shared, shared: 'other' }]))
  assert.ok(!exhausted('codex', 'first', [shared]))
  const second = { ...peer, shared: 'second-account', sourceKey: 'second' }
  const sameLogin = { ...peer, sourceKey: 'other-computer' }
  assert.ok(exhausted('claudeAgent', 'first', [shared, second]))
  assert.ok(!exhausted('claudeAgent', 'second', [shared, second]))
  assert.ok(!exhausted('claudeAgent', undefined, [shared]))
  assert.ok(!exhausted('claudeAgent', 'first', [{ ...shared, sourceKey: undefined }]))
  assert.ok(exhausted('claudeAgent', 'other-computer', [sameLogin], [shared, sameLogin]))
  const load = { capturedAt, cpu: 96, memoryUsedBytes: 2 ** 30, memoryTotalBytes: 16 * 2 ** 30, cores: 12 }
  assert.equal(pressure({ load }), 2)
  assert.equal(pressure({ load: { ...load, cpu: 10, memoryUsedBytes: 15 * 2 ** 30 } }), 2)
  assert.equal(pressure({ load: { ...load, cpu: 10 } }), 0)
  const monitorCiphertext = encryptExecutorCommandJson('dev-fixture', {
    ...load, os: 'linux', processor: 'fixture', gpu: null, history: [], processes: [],
    diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 20,
    subscriptions: [{ provider: 'codex', sourceKey: 'codex', accountKey: 'test', account: 'fixture@example.test',
      plan: null, status: 'ready', checkedAt: capturedAt,
      windows: [{ id: 'a', kind: 'weekly', remainingPercent: 0, resetsAt: null }] }],
  })
  await prisma.executor.update({ where: { id: route.machineId }, data: {
    monitorCiphertext, monitorObservedAt: at, lastSeenAt: at,
  } })
  const input = startArgs.parse(args)
  const alternate = { ...input.modelSelection, choiceId: devT3ChoiceId({ ...route, encryption: 'dev-fixture' }, 'second') }
  const choice = { ...route, providers: ['codex', 'second'] }
  let reads = 0
  let sameProvider = false
  let secondEffort = 'high'
  const client = new DevT3Client(async name => {
    if (name === 't3_project_read') return { isError: false, content: [], structuredContent: { id: 'demo',
      repositoryIdentity: { locator: { source: 'git-remote', remoteUrl: 'https://forge.example/demo/app' } } } }
    assert.equal(name, 'orchestrator_capabilities')
    reads++
    const providers = choice.providers.map(providerInstanceId => ({ providerInstanceId,
      driverKind: sameProvider || providerInstanceId === 'codex' ? 'codex' : 'claudeAgent',
      canRunChildTask: true, constraints: [],
      models: [{ id: 'fixture', options: [{ id: 'effort',
        values: [providerInstanceId === 'codex' ? 'high' : secondEffort] }] }] }))
    return { isError: false, content: [], structuredContent: { providers } }
  }, async () => {})
  const connect = async () => ({ client, credentialDigest: 'fixture' })
  const plan = (changes: Partial<typeof input>) =>
    planTicketLaunch(ctx, { ...input, ...changes }, choice, [choice], connect, false)
  const where = { id: route.environmentId }
  const original = await prisma.devEnvironment.findUniqueOrThrow({ where })
  try {
    await assert.rejects(plan({ requires: ['missing-sdk'] }), /approve setup/)
    await assert.rejects(plan({ platform: 'windows' }), /approve setup/)
    await assert.rejects(plan({}), /exhausted/)
    reads = 0
    const actual = await plan({ alternatives: [input.modelSelection, alternate, input.modelSelection] })
    assert.equal(reads, 2)
    assert.deepEqual(actual.exhausted, [input.modelSelection.choiceId])
    assert.deepEqual(actual.choice, alternate)
    assert.equal(actual.checked.modelSelection.instanceId, 'second')
    sameProvider = true
    const remoteEnvironmentId = original.remoteEnvironmentId ?? randomUUID()
    await prisma.devEnvironment.update({ where, data: { remoteEnvironmentId } })
    const reading = (instance: string, remainingPercent: number, group = 0) => ({
      providerKey: createHash('sha256').update(JSON.stringify(['codex', remoteEnvironmentId + ':' + instance])).digest('hex'),
      remainingPercent, comparableGroup: group, checkedAt: capturedAt, expiresAt: new Date(at.getTime() + 240_000).toISOString(),
    })
    const allowances = [reading('codex', 6), reading('second', 83)]
    const update = (t3Allowances: typeof allowances) => prisma.executor.update({ where: { id: route.machineId }, data: {
      monitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
        ...load, os: 'linux', processor: 'fixture', gpu: null, history: [], processes: [],
        diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 20, subscriptions: [],
      }),
      devMonitorCiphertext: encryptExecutorCommandJson('dev-fixture', {
        capturedAt, activeT3Sessions: 0, toolchain: {}, t3Allowances,
      }),
    } })
    await update(allowances)
    reads = 0
    await assert.rejects(plan({}), (error: Error) => {
      assert.deepEqual(JSON.parse(error.message), { reason: 'prefer_available_account', modelSelection: alternate })
      return true
    })
    assert.equal(reads, 1, 'one provider catalogue suffices for both accounts')
    assert.equal((await plan({ modelSelection: alternate })).checked.modelSelection.instanceId, 'second')
    // A more generous allowance cannot relax the requested effort.
    secondEffort = 'low'
    assert.equal((await plan({})).checked.modelSelection.instanceId, 'codex')
    secondEffort = 'high'
    const options = [{ choice: input.modelSelection, instance: 'codex', driver: 'codex' },
      { choice: alternate, instance: 'second', driver: 'codex' }]
    const usage: AccountReadings = { allowances, readings: [], remoteEnvironmentId }
    const offered = options.map(o => ({ driver: o.driver, choiceId: o.choice.choiceId }))
    describeAllowances(offered, new Map(options.map(o => [o.choice.choiceId, o.instance])), usage)
    assert.deepEqual(offered, options.map((o, index) => ({
      choiceId: o.choice.choiceId, driver: o.driver, allowance: 'remaining', allowanceRank: 2 - index,
    })))
    const compare = (u: AccountReadings, time = at.getTime()) => accountDecision(options, u, () => false, time).kind
    assert.equal(compare({ ...usage, remoteEnvironmentId: randomUUID() }), 'refresh')
    assert.equal(compare(usage, at.getTime() + 240_000), 'refresh')
    assert.equal(compare({ ...usage, allowances: [...allowances, allowances[0]!] }), 'refresh')
    assert.equal(compare({ ...usage, allowances: [reading('codex', 20), reading('second', 20)] }), 'accept')
    assert.equal(compare({ ...usage, allowances: [reading('codex', 8), reading('second', 90, 1)] }), 'incomparable')
    await update([reading('codex', 0), reading('second', 0)])
    await assert.rejects(plan({}), /exhausted/)
    await update([reading('codex', 60)])
    await assert.rejects(plan({}), /current T3 limits/)
    // Lost reply retries recover the original request and never change its account.
    const recovered = await planTicketLaunch(ctx, input, choice, [choice], connect, true)
    assert.deepEqual(recovered.choice, input.modelSelection)
  } finally {
    await prisma.devEnvironment.update({ where, data: { remoteEnvironmentId: original.remoteEnvironmentId } })
    await prisma.executor.update({ where: { id: route.machineId }, data: {
      monitorCiphertext: null, devMonitorCiphertext: null, monitorObservedAt: null, lastSeenAt: new Date(),
    } })
  }
}
