import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { LocalInferenceCoordinator } from '../src/local-inference-coordinator.js'
import type { ChatgptInferenceSource } from '../src/chatgpt-auth-provider.js'

const source: ChatgptInferenceSource = { kind: 'chatgpt', processing: 'openai_cloud', billingSource: 'personal_plan',
  profileId: '00000000-0000-4000-8000-000000000001', accountGeneration: 2, consentRevision: 3 }
const fixture = async (t: test.TestContext) => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-cloud-capacity-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  const security = process.platform === 'win32' ? { helper: async () => undefined } : {}
  const directory = join(root, 'cloud')
  const options = { directory, security }
  return { cloud: await LocalInferenceCoordinator.openChatgpt(source, options), options,
    physical: await LocalInferenceCoordinator.open({ directory: join(root, 'physical'), security }) }
}
const termination = () => ({ inferenceSource: source, attemptId: randomUUID(), admissionId: randomUUID(),
  fence: randomUUID(), resourceId: randomUUID() })

test('cloud unknown releases local transport concurrency while retaining an unconfirmed durable receipt', async (t) => {
  const { cloud, physical, options } = await fixture(t)
  const local = await physical.acquire()
  assert.ok(local)
  await local.bind({ ...termination(), inferenceSource: undefined })
  await local.finish(false)
  const lease = await cloud.acquire()
  assert.ok(lease)
  const identity = termination()
  await lease.bind(identity)
  await lease.finish(false)
  assert.equal(await cloud.healthReason(), null)
  assert.equal(await physical.healthReason(), 'termination_uncertain')
  assert.equal(await physical.acquire(), null)
  await assert.rejects(cloud.confirmStopped(), /cannot confirm/)
  await assert.rejects(cloud.flushTerminations(async () => { throw new Error('offline') }), /offline/)
  const restarted = await LocalInferenceCoordinator.openChatgpt(source, options)
  const next = await restarted.acquire()
  assert.ok(next, 'a different cloud root can use the profile while prior liability remains unknown')
  await next.releaseIdle()
  const receipts: unknown[] = []
  await restarted.flushTerminations(async (receipt) => { receipts.push(receipt) })
  assert.deepEqual(receipts, [{ ...identity, confirmed: false }])
  await restarted.flushTerminations(async () => { assert.fail('acknowledged receipt must not repeat') })
})

test('exact source is bound to pool, control and admission; a cloud directory cannot become physical', async (t) => {
  const { cloud, options } = await fixture(t)
  await assert.rejects(LocalInferenceCoordinator.open(options), /cannot become physical/)
  await assert.rejects(LocalInferenceCoordinator.openChatgpt({ ...source, accountGeneration: 3 }, options), /source needs repair/)
  const control = { resourceId: randomUUID(), capacity: 1, controlRevision: 1, paused: false, healthReason: null }
  await assert.rejects(cloud.syncControl(control), /source does not match/)
  await cloud.syncControl({ ...control, inferenceSource: source })
  const lease = await cloud.acquire()
  assert.ok(lease)
  await assert.rejects(lease.bind({ ...termination(), inferenceSource: undefined }), /source does not match/)
  await lease.releaseIdle()
})

test('dead cloud transport produces unknown receipt; interrupted slot cleanup preserves already-known completion', async (t) => {
  const { cloud, options } = await fixture(t)
  const lease = await cloud.acquire()
  assert.ok(lease)
  const identity = termination()
  await lease.bind(identity)
  const slotPath = join(options.directory, 'slot-0.json')
  const slot = JSON.parse(await readFile(slotPath, 'utf8')) as Record<string, unknown>
  // Structural crash fixture: durable running slot belongs to an absent process.
  await writeFile(slotPath, JSON.stringify({ ...slot, pid: 0 }))
  const receipts: unknown[] = []
  await cloud.flushTerminations(async (receipt) => { receipts.push(receipt) })
  assert.deepEqual(receipts, [{ ...identity, confirmed: false }])
  const next = await cloud.acquire()
  assert.ok(next)
  const completed = termination()
  await next.bind(completed)
  const interrupted = JSON.parse(await readFile(slotPath, 'utf8')) as Record<string, unknown>
  await writeFile(join(options.directory, `termination-${next.requestId}.json`),
    JSON.stringify({ ...completed, confirmed: true }), { mode: 0o600 })
  await writeFile(slotPath, JSON.stringify({ ...interrupted, pid: 0 }))
  await cloud.flushTerminations(async (receipt) => { assert.deepEqual(receipt, { ...completed, confirmed: true }) })
  assert.ok(await cloud.acquire())
})
