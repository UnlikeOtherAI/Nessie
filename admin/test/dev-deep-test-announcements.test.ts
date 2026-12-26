import assert from 'node:assert/strict'
import test from 'node:test'

import { liveRetryDelayMs, withAnnouncement, type FindingAnnouncement } from '../src/lib/deep-test-model'

const heard = (over: Partial<FindingAnnouncement>): FindingAnnouncement => ({
  at: '2026-12-26T10:00:00.000Z', eventSeq: 1, eventType: 'finding.proposed', findingId: 'order-lookup',
  investigationId: 'inv-1', jobId: 'job-1', severity: 'high', status: 'proposed',
  title: 'Order lookup does not check who is asking', track: 'security', where: 'src/orders.ts', ...over,
})

test('a finding is one line however often DeepTest reports on it', () => {
  const found = withAnnouncement([], heard({}))
  const second = withAnnouncement(found, heard({ eventSeq: 2, findingId: 'refund-limit', title: 'Refunds have no limit' }))
  assert.deepEqual(second.map((item) => item.findingId), ['refund-limit', 'order-lookup'])

  const checked = withAnnouncement(second, heard({ eventSeq: 3, eventType: 'finding.validated', severity: 'critical' }))
  assert.deepEqual(checked.map((item) => [item.findingId, item.severity]), [['refund-limit', 'high'], ['order-lookup', 'critical']])

  const rejected = withAnnouncement(checked, heard({ eventSeq: 4, eventType: 'finding.rejected' }))
  assert.deepEqual(rejected.map((item) => item.findingId), ['refund-limit'])
})

test('news about a finding the page already lists is not a new finding', () => {
  assert.deepEqual(withAnnouncement([], heard({ eventType: 'finding.validated' })), [])
  assert.deepEqual(withAnnouncement([], heard({ eventType: 'finding.updated' })), [])
})

test('a stream DeepTest keeps refusing is asked for less and less often', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 200].map(liveRetryDelayMs),
    [2_500, 5_000, 10_000, 20_000, 40_000, 60_000, 60_000])
})
