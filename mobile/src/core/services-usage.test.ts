import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import {
  attachedProductUsage, attachProductUsage, observeProductOperation, USAGE_ENDPOINTS, type UsageBatch,
} from '../../../admin/src/lib/product-usage'
import { nativeChatPalette } from '../components/native-chat-palette'
import { room } from './core-fixtures'
import { stage } from './service-fixtures'
import { FLUSH_MS, UsageCounter } from './services/usage'

const KEY = 'nessie.product-counts.v1'
const OLDER = 'nessie.native-language'

beforeEach(() => attachProductUsage(null))

const setUp = async ({ stored = {}, endpoint = USAGE_ENDPOINTS[0], platform = 'ios', beforeSave }: {
  stored?: Record<string, string>; endpoint?: string; platform?: 'ios' | 'android'
  beforeSave?: (value: string) => Promise<void>
} = {}) => {
  const set = await stage()
  const batches: UsageBatch[] = []
  const counter = new UsageCounter({
    endpoint, platform, front: set.front, report: set.report, olderKey: OLDER,
    storage: {
      getItem: key => Promise.resolve(stored[key] ?? null),
      setItem: async (key, value) => {
        if (beforeSave) await beforeSave(value)
        stored[key] = value
      },
    },
    send: (_endpoint, batch) => {
      batches.push(batch)
      return Promise.resolve()
    },
  })
  counter.attach(set)
  const kept = () => (JSON.parse(stored[KEY] ?? '{}') as { enabled?: boolean }).enabled
  const rows = () => batches.flatMap(batch => batch.rows).map(({ activity, measure }) => `${activity} ${measure}`)
  const choice = () => nativeChatPalette(set.chrome.getState(), 0, 'en-GB').productCounts
  return { ...set, batches, choice, counter, kept, rows, stored }
}

test('a fresh installation counts the sections a person opens, and says nothing of who or what', async () => {
  const { batches, context, counter, kept, messages, navigation, pass, rest, rows } = await setUp()
  const stop = counter.service.start(context)
  await rest()
  assert.equal(kept(), true)
  navigation.open(room(1))
  navigation.open('/admin/usage')
  await pass(FLUSH_MS)
  assert.ok(rows().includes('app app_open'))
  assert.ok(rows().includes('channels area_open'))
  assert.ok(rows().includes('channels first_action'))
  assert.ok(rows().includes('admin area_open'))
  assert.equal(rows().filter(row => row === 'channels area_open').length, 1)
  assert.doesNotMatch(JSON.stringify(batches), /ada|team-1|org-1|0000-4000|\//)
  assert.deepEqual(messages(), [])
  stop()
  assert.equal(attachedProductUsage(), null)
})

test('an installation that had a web page starts off, for its choice there cannot be read', async () => {
  const { batches, context, counter, kept, navigation, pass, rest } = await setUp({ stored: { [OLDER]: 'cs' } })
  counter.service.start(context)
  await rest()
  navigation.open(room(1))
  await pass(FLUSH_MS)
  assert.equal(kept(), false)
  assert.deepEqual(batches, [])
})

test('a saved choice stands, whatever version ran before', async () => {
  const on = JSON.stringify({ version: 1, enabled: true, day: '1970-01-01' })
  const kept = await setUp({ stored: { [OLDER]: 'cs', [KEY]: on } })
  kept.counter.service.start(kept.context)
  await kept.rest()
  assert.equal(attachedProductUsage()?.getSnapshot().enabled, true)

  const off = await setUp({ stored: { [KEY]: JSON.stringify({ version: 1, enabled: false, day: '' }) } })
  off.counter.service.start(off.context)
  await off.rest()
  assert.equal(attachedProductUsage()?.getSnapshot().enabled, false)
})

test('the switch and the saves of the hosted screens use the same counter', async () => {
  const { context, counter, foreground, kept, rest, rows } = await setUp()
  counter.service.start(context)
  await rest()
  await observeProductOperation('document_create', () => Promise.resolve())
  await foreground(false)
  assert.ok(rows().includes('document_create activity_complete'))
  attachedProductUsage()?.setConsent(false)
  await rest()
  assert.equal(kept(), false)
})

for (const platform of ['ios', 'android'] as const) {
  test(`${platform} shows a refused Off on Profile until a retry succeeds, including after changing teams`, async () => {
    let refuse = false
    const f = await setUp({ platform, beforeSave: async () => {
      if (refuse) throw new Error('Storage full')
    } })
    const stop = f.counter.service.start(f.context)
    await f.rest()
    assert.equal(f.choice(), 'on')
    const late = attachedProductUsage()?.begin('chat_send')
    refuse = true
    attachedProductUsage()?.setConsent(false)
    assert.equal(f.choice(), 'saving-off')
    await f.rest()
    assert.equal(f.choice(), 'failed')
    assert.equal(f.kept(), true)
    stop()
    assert.equal(f.choice(), '')
    refuse = false
    const finish = f.counter.service.start(f.context)
    await f.rest()
    assert.equal(f.choice(), 'failed')
    late?.(true)
    f.navigation.open(room(1))
    await f.pass(FLUSH_MS)
    assert.deepEqual(f.batches, [])
    attachedProductUsage()?.setConsent(false)
    await f.rest()
    assert.equal(f.choice(), 'off')
    assert.equal(f.kept(), false)
    finish()
  })

  test(`${platform} waits for storage and preserves the last tap across a change of team`, async () => {
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const writes: boolean[] = []
    const f = await setUp({
      platform, stored: { [KEY]: JSON.stringify({ version: 1, enabled: false, day: '' }) },
      beforeSave: async value => {
        writes.push(JSON.parse(value).enabled)
        if (writes.length === 1) await held
      },
    })
    const stop = f.counter.service.start(f.context)
    await f.rest()
    assert.equal(f.choice(), 'off')
    attachedProductUsage()?.setConsent(true)
    assert.equal(f.choice(), 'saving-on')
    await f.pass(FLUSH_MS)
    assert.deepEqual(f.batches, [])
    attachedProductUsage()?.setConsent(false)
    assert.equal(f.choice(), 'saving-off')
    assert.deepEqual(writes, [true])
    stop()
    const finish = f.counter.service.start(f.context)
    await f.rest()
    release()
    await f.pass(FLUSH_MS)
    assert.deepEqual(writes, [true, false])
    assert.deepEqual(f.batches, [])
    assert.equal(f.choice(), 'off')
    assert.equal(f.kept(), false)
    finish()
  })
}

test('a failed first write keeps sharing off and offers to save Off', async () => {
  const f = await setUp({ beforeSave: () => Promise.reject(new Error('Storage unavailable')) })
  const stop = f.counter.service.start(f.context)
  await f.rest()
  assert.equal(f.choice(), 'failed')
  await f.pass(FLUSH_MS)
  assert.deepEqual(f.batches, [])
  assert.equal(f.kept(), undefined)
  stop()
})

test('a build without a collector counts and keeps nothing', async () => {
  const { batches, choice, context, counter, pass, stored } = await setUp({ endpoint: '' })
  counter.service.start(context)
  await pass(FLUSH_MS)
  assert.equal(choice(), '')
  assert.deepEqual([batches, stored, attachedProductUsage()], [[], {}, null])
})
