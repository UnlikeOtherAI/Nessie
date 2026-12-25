import { randomUUID } from 'node:crypto'
import { fixtureAtRestKeyRing } from '../src/run/at-rest-key-ring.fixture.js'
import { localFixtureAdmission } from '../src/run/local-human-authority.fixture.js'
import { createContextAdmissionFixture } from '../src/run/execute/context-admission.fixture.js'
import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'
import { captureWorkerFault, captureWorkerRemoteFault } from '../src/instrument.js'
import { stopStandaloneWorker } from '../src/lifecycle.js'
import { dispatchNextMailboxMessage } from '../src/control/mailbox.js'
import { createCrashCheckpointWriter, loadCrashCheckpoint } from '../src/run/execute/crash-checkpoint.js'

const collectEvents = (t: TestContext) => {
  resetNodeErrorReportingForTest()
  t.after(resetNodeErrorReportingForTest)
  const events: Array<{ tags?: Record<string, unknown> }> = []
  initNodeErrorReporting({
    dsn: undefined,
    component: 'api',
    surface: 'api',
    onEvent: (event) => events.push(event),
  })
  return events
}

test('embedded worker faults share the API reporter and omit private remote details', (t) => {
  const events = collectEvents(t)
  const privateCode = 'customer-4471-token'
  const privateError = Object.assign(new Error('Alice sent private@example.test as the prompt'), {
    code: privateCode,
    headers: { authorization: 'private-bearer-header' },
    toolArgs: { query: 'private-tool-argument' },
    url: 'https://private.provider.test',
  })
  assert.equal(captureWorkerRemoteFault(privateError, 'mcp_dispatch', 'unexpected_dispatch_failure'), true)
  assert.equal(captureWorkerRemoteFault(privateError, 'mcp_dispatch', 'unexpected_dispatch_failure'), false)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.component, 'worker')
  assert.equal(events[0]?.tags?.mode, 'embedded')
  assert.equal(events[0]?.tags?.surface, 'worker')
  const event = JSON.stringify(events)
  for (const privateValue of [
    'Alice', 'private@example.test', 'private-bearer-header', privateCode,
    'private-tool-argument', 'private.provider.test',
  ]) {
    assert.equal(event.includes(privateValue), false)
  }
})

test('worker cancellation and upstream 429 failures stay quiet', (t) => {
  const events = collectEvents(t)
  assert.equal(captureWorkerFault(new DOMException('cancelled', 'AbortError'), 'run', 'cancelled'), false)
  const throttled = new Error('connector failure', { cause: Object.assign(new Error('rate limit'), { status: 429 }) })
  assert.equal(captureWorkerRemoteFault(throttled, 'run_context', 'compaction_failed'), false)
  assert.deepEqual(events, [])
})

test('standalone signal shutdown reports stop failure and returns a nonzero exit code', async (t) => {
  const events = collectEvents(t)
  const log = t.mock.method(console, 'error', () => undefined)
  assert.equal(await stopStandaloneWorker(async () => { throw new Error('database closed') }), 1)
  assert.equal(await stopStandaloneWorker(async () => undefined), 0)
  assert.equal(log.mock.callCount(), 1)
  assert.equal(events[0]?.tags?.fault_code, 'worker_stop_failed')
  assert.equal(events.length, 1)
})

test('corrupt and unserializable checkpoints are reported, while ordinary fencing stays quiet', async (t) => {
  const events = collectEvents(t)
  t.mock.method(console, 'warn', () => undefined)
  const prisma = {
    runCheckpoint: { findUnique: async () => ({ crashState: 'private checkpoint' }) },
    $executeRaw: async () => 0,
  } as unknown as Parameters<typeof loadCrashCheckpoint>[0]
  assert.equal(await loadCrashCheckpoint(prisma, 'run'), null)
  const writer = createCrashCheckpointWriter(prisma, {
    agentId: 'agent', organizationId: 'org', rootMessageId: null, runId: 'run', taskId: 'task', threadId: 'thread',
  }, 'token', fixtureAtRestKeyRing)
  const checkpoint = { messages: [], iterations: 3 } as unknown as Parameters<typeof writer.write>[0]
  assert.equal(await writer.write(checkpoint), false)
  const circular = { circular: {} }
  circular.circular = circular
  assert.equal(await writer.write({ ...checkpoint, ...circular }), false)
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['corrupt_state', 'serialization_failed'])
  assert.doesNotMatch(JSON.stringify(events), /private checkpoint/)
})

test('mailbox authorization retries infrastructure errors and settles typed refusals quietly', async (t) => {
  const events = collectEvents(t)
  const lookupFailure = new Error('Database lookup failed')
  const findFirst = t.mock.fn(async () => null)
  findFirst.mock.mockImplementationOnce(async () => { throw lookupFailure }, 0)
  const updateMany = t.mock.fn(async () => ({ count: 1 }))
  const ids = { runId: randomUUID(), userId: randomUUID(), organizationId: randomUUID(), channelId: randomUUID(),
    teamId: randomUUID(), agentId: randomUUID(), projectId: randomUUID() }
  const prisma = {
    ...createContextAdmissionFixture(ids),
    $queryRaw: async () => [{ id: 'mailbox', attempts: 1, taskSetId: randomUUID(), actorId: ids.userId,
      actorType: 'user', organizationId: ids.organizationId, toAgentId: ids.agentId, threadId: randomUUID(),
      channelId: ids.channelId }],
    thread: { findUnique: async () => ({ channelId: ids.channelId, channel: {
      organizationId: ids.organizationId, teamId: ids.teamId, projectId: ids.projectId,
    } }) },
    agentBinding: { findFirst: async () => ({ id: randomUUID() }) },
    taskSet: { findFirst },
    agentMailboxMessage: { updateMany },
  } as unknown as Parameters<typeof dispatchNextMailboxMessage>[0]
  const realtime = {} as Parameters<typeof dispatchNextMailboxMessage>[1]

  await assert.rejects(dispatchNextMailboxMessage(prisma, realtime, localFixtureAdmission(prisma)), lookupFailure)
  assert.equal(updateMany.mock.callCount(), 0)
  assert.equal(await dispatchNextMailboxMessage(prisma, realtime, localFixtureAdmission(prisma)), true)
  assert.equal(findFirst.mock.callCount(), 2)
  assert.equal(updateMany.mock.callCount(), 1)
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['mailbox_dispatch_failed'])
})
