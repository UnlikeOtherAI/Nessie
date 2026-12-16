import assert from 'node:assert/strict'
import { devT3ChoiceId, DevT3Client } from '@nessie/mcp-manage'
import { encryptExecutorCommandJson } from '../../../packages/executor-manage/src/executor-command-codec.js'
import { planTicketLaunch, pressure, exhausted } from '../../src/run/dev-ticket-placement.js'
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
  const client = new DevT3Client(async name => {
    if (name === 't3_project_read') return { isError: false, content: [], structuredContent: { id: 'demo',
      repositoryIdentity: { locator: { source: 'git-remote', remoteUrl: 'https://forge.example/demo/app' } } } }
    assert.equal(name, 'orchestrator_capabilities')
    reads++
    const providers = choice.providers.map(providerInstanceId => ({ providerInstanceId,
      driverKind: providerInstanceId === 'codex' ? 'codex' : 'claudeAgent', canRunChildTask: true, constraints: [],
      models: [{ id: 'fixture', options: [{ id: 'effort', values: ['high'] }] }] }))
    return { isError: false, content: [], structuredContent: { providers } }
  }, async () => {})
  const connect = async () => ({ client, credentialDigest: 'fixture' })
  const plan = (changes: Partial<typeof input>) =>
    planTicketLaunch(ctx, { ...input, ...changes }, choice, [choice], connect, false)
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
  } finally {
    await prisma.executor.update({ where: { id: route.machineId }, data: {
      monitorCiphertext: null, monitorObservedAt: null, lastSeenAt: new Date(),
    } })
  }
}
