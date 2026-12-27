import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ProductUsage, UsagePreference, USAGE_ENDPOINTS, attachProductUsage, observeProductOperation,
  type UsageBatch, type UsageOperation, type UsageArea } from '../src/lib/product-usage'

const fixture = (endpoint: string = USAGE_ENDPOINTS[1]) => {
  const state = { now: 0, today: '2026-10-24', saved: '', failSave: false }
  const requests: UsageBatch[] = []
  let signal: AbortSignal | undefined
  let pending: Promise<void> | undefined
  const usage = new ProductUsage({ endpoint, platform: 'web', now: () => state.now, today: () => state.today,
    storage: new UsagePreference(() => state.saved || null, value => {
      if (state.failSave) throw new Error('Storage denied')
      state.saved = value
    }),
    send: async (_url, batch, abort) => { requests.push(batch); signal = abort; await pending },
  })
  const total = (measure: string, activity?: string) => requests.flatMap(request => request.rows)
    .filter(row => row.measure === measure && (!activity || row.activity === activity))
    .reduce((sum, row) => sum + row.value, 0)
  return { usage, state, requests, total, signal: () => signal,
    hold: (promise: Promise<void>) => { pending = promise } }
}

test('unapproved endpoints never send or persist a choice', async () => {
  for (const endpoint of ['', 'https://example.test/collect', USAGE_ENDPOINTS[1] + '?extra=1']) {
    const f = fixture(endpoint)
    f.usage.restore(); f.usage.setConsent(true); f.usage.openArea('channels'); f.usage.begin('chat_send')(true)
    await f.usage.flush()
    assert.deepEqual(f.requests, []); assert.equal(f.state.saved, '')
    assert.equal(f.usage.getSnapshot().available, false)
  }
})

test('fresh installs count by default while an explicit saved off choice survives restart', async () => {
  const f = fixture()
  f.usage.restore(); f.usage.openArea('channels'); f.usage.begin('chat_send')(true)
  await f.usage.flush()
  assert.equal(f.usage.getSnapshot().enabled, true)
  assert.equal(f.total('app_open'), 1); assert.equal(f.total('activity_complete'), 1)
  assert.equal(JSON.parse(f.state.saved).enabled, true)
  f.usage.setConsent(false); f.usage.dispose(); f.usage.restore()
  f.usage.begin('chat_send')(true); await f.usage.flush()
  assert.equal(f.usage.getSnapshot().enabled, false); assert.equal(f.requests.length, 1)
})

test('a saved choice precedes collection, failures fail closed, and retry saves off', async () => {
  const f = fixture()
  f.state.failSave = true; f.usage.restore()
  assert.deepEqual(f.usage.getSnapshot(), { available: true, enabled: false, saveError: true, saving: null })
  await f.usage.flush(); assert.deepEqual(f.requests, [])
  f.state.failSave = false; f.usage.setConsent(false)
  assert.deepEqual(JSON.parse(f.state.saved), { version: 1, enabled: false, day: '' })
  f.usage.setConsent(true)
  assert.equal(JSON.parse(f.state.saved).enabled, true)
  await f.usage.flush(); assert.equal(f.total('app_open'), 1)
})

test('closed activities and actual operation outcomes exclude inputs and duplicate completions', async () => {
  const f = fixture(); f.usage.openArea('channels'); f.usage.setConsent(true)
  f.usage.openArea('secret document title' as UsageArea)
  f.usage.begin('secret message' as UsageOperation)(true)
  const finish = f.usage.begin('chat_send'); finish(true); finish(true)
  f.usage.begin('task_create')(false)
  await f.usage.flush()
  assert.equal(f.total('activity_leave'), 0)
  assert.equal(f.total('activity_complete', 'chat_send'), 1)
  assert.equal(f.total('load_error', 'task_create'), 1)
  assert.equal(f.total('activity_complete', 'task_create'), 0)
  assert.doesNotMatch(JSON.stringify(f.requests), /secret|user|token|title|url/i)
  assert.deepEqual(Object.keys(f.requests[0]).sort(), ['platform', 'rows', 'schema'])
})

test('active time stops after fifteen idle seconds and excludes paused/background time', async () => {
  const f = fixture(); f.usage.setConsent(true); f.usage.openArea('projects'); f.usage.input()
  f.state.now = 60_000; f.usage.tick(); f.usage.pause(true)
  f.state.now += 50_000; f.usage.input(); f.usage.pause(false)
  f.state.now += 50_000; f.usage.tick(); await f.usage.flush()
  assert.equal(f.total('active_seconds'), 15)
  assert.equal(f.total('first_action'), 1)
  assert.equal(f.total('progress'), 0)
})

test('revocation drops buffered rows, aborts in-flight requests and fences late completions', async () => {
  const f = fixture(); f.usage.setConsent(true)
  let release!: () => void
  f.hold(new Promise<void>(resolve => { release = resolve }))
  const flushing = f.usage.flush()
  const late = f.usage.begin('document_create')
  f.usage.setConsent(false)
  assert.equal(f.signal()?.aborted, true)
  late(true); release(); await flushing; await f.usage.flush()
  assert.equal(f.requests.length, 1)
  assert.equal(JSON.parse(f.state.saved).day, '')
  f.usage.restore(); await f.usage.flush(); assert.equal(f.requests.length, 1)
  f.usage.setConsent(true); late(true); await f.usage.flush()
  assert.equal(f.total('activity_complete'), 0)
})

test('another tab revoking consent and owner disposal drop pending data', async () => {
  const f = fixture(); f.usage.setConsent(true); f.usage.begin('task_create')(true)
  f.state.saved = ''; f.usage.storageChanged(); await f.usage.flush()
  assert.equal(f.usage.getSnapshot().enabled, false); assert.deepEqual(f.requests, [])
  f.usage.setConsent(true); const late = f.usage.begin('chat_send'); f.usage.dispose()
  late(true); await f.usage.flush(); assert.deepEqual(f.requests, [])
})

test('bounded memory expires old rows and caps counts without retaining an outbox', async () => {
  const f = fixture(); f.usage.setConsent(true)
  for (let index = 0; index < 1200; index++) f.usage.begin('chat_send')(true)
  await f.usage.flush()
  assert.equal(f.total('activity_complete'), 1000)
  assert.ok(f.requests[0].rows.length <= 100)
  f.usage.begin('task_create')(true); f.state.now += 600_001
  await f.usage.flush(); assert.equal(f.requests.length, 1)
  assert.deepEqual(Object.keys(JSON.parse(f.state.saved)).sort(), ['day', 'enabled', 'version'])
})

test('return buckets use only a valid local date and do not identify people', async () => {
  for (const [day, measure] of [
    ['2026-10-24', 'return_same_day'], ['2026-10-23', 'return_next_day'],
    ['2026-10-17', 'return_within_week'], ['2026-10-01', 'return_later'],
    ['2026-02-30', 'none'], ['2027-10-24', 'none'], ['garbage', 'none'],
  ]) {
    const f = fixture(); f.state.saved = JSON.stringify({ version: 1, enabled: true, day })
    f.usage.restore(); await f.usage.flush()
    const returns = f.requests[0].rows.filter(row => row.measure.startsWith('return_'))
    assert.equal(returns.length, measure === 'none' ? 0 : 1)
    if (measure !== 'none') assert.equal(returns[0].measure, measure)
  }
  for (const saved of ['not-json', 'x'.repeat(513), '{"version":2,"enabled":true}']) {
    const f = fixture(); f.state.saved = saved; f.usage.restore(); await f.usage.flush()
    assert.deepEqual(f.requests, [])
  }
})

test('the operation wrapper preserves values and failures without accepting their content', async () => {
  const f = fixture(); f.usage.setConsent(true); attachProductUsage(f.usage)
  try {
    const result = { id: 'private-id', body: 'private-message' }
    assert.equal(await observeProductOperation('chat_send', async () => result), result)
    const error = new Error('private failure details')
    await assert.rejects(observeProductOperation('document_create', async () => { throw error }), value => value === error)
    await f.usage.flush()
    assert.equal(f.total('activity_complete'), 1); assert.equal(f.total('load_error'), 1)
    assert.doesNotMatch(JSON.stringify(f.requests), /private/)
  } finally { attachProductUsage(null); f.usage.dispose() }
})
