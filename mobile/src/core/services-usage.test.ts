import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import {
  attachedProductUsage, attachProductUsage, observeProductOperation, USAGE_ENDPOINTS, type UsageBatch,
} from '../../../admin/src/lib/product-usage'
import { room } from './core-fixtures'
import { stage } from './service-fixtures'
import { FLUSH_MS, UsageCounter } from './services/usage'

const KEY = 'nessie.product-counts.v1'
const OLDER = 'nessie.native-language'

beforeEach(() => attachProductUsage(null))

const setUp = async ({ stored = {}, endpoint = USAGE_ENDPOINTS[0] }: {
  stored?: Record<string, string>; endpoint?: string
} = {}) => {
  const set = await stage()
  const batches: UsageBatch[] = []
  const counter = new UsageCounter({
    endpoint, platform: 'ios', front: set.front, report: set.report, olderKey: OLDER,
    storage: {
      getItem: key => Promise.resolve(stored[key] ?? null),
      setItem: (key, value) => {
        stored[key] = value
        return Promise.resolve()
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
  return { ...set, batches, counter, kept, rows, stored }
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
  assert.equal(kept(), false)
})

test('a build without a collector counts and keeps nothing', async () => {
  const { batches, context, counter, pass, stored } = await setUp({ endpoint: '' })
  counter.service.start(context)
  await pass(FLUSH_MS)
  assert.deepEqual([batches, stored, attachedProductUsage()], [[], {}, null])
})
