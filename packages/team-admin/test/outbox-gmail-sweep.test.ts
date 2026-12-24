import assert from 'node:assert/strict'
import test from 'node:test'

import { gmailReplySweep } from '../src/comms-private-gmail-sweep.js'

const streams = (count: number, prefix: string) => Array.from({ length: count }, (_, n) => ({
  id: prefix + String(n).padStart(3, '0'),
  externalStreamId: prefix + n,
  conversations: [{ conversation: { awaitingFirstReply: true } }],
}))

test('a large private Gmail queue catches up without repeatedly opening the same first conversations', () => {
  const recent = streams(50, 'inbox')
  const awaiting = streams(302, 'waiting')
  const pending = streams(38, 'outbound:')
  const all = [...recent, ...awaiting, ...pending]
  const refs = recent.map((s) => ({ id: s.externalStreamId, historyId: '100' }))
  const backfilled = new Set<string>()
  const probed = new Set<string>()
  let cursor: string | null = null
  let inboxReads = 0
  for (let iteration = 0; iteration < 51; iteration++) {
    const sweep = gmailReplySweep(all.reverse(), cursor)
    assert.equal(sweep.backfill.length, 8)
    sweep.backfill.forEach((s) => backfilled.add(s.id))
    const batch = sweep.select(refs)
    assert.ok(batch.candidates.length <= 16)
    for (const stream of batch.candidates) {
      if (recent.includes(stream)) inboxReads += 1
      else probed.add(stream.id)
      batch.record(stream)
    }
    cursor = batch.cursor()
  }
  assert.equal(inboxReads, 50)
  assert.equal(probed.size, awaiting.length)
  assert.equal(backfilled.size, pending.length)
})

test('missing versions, disappearing rows and unprocessed changes remain eligible on the next pass', () => {
  const all = streams(12, 'inbox')
  const refs = all.map((s) => ({ id: s.externalStreamId, historyId: null }))
  const batch = gmailReplySweep(all, null).select(refs)
  assert.equal(batch.candidates.length, 10)
  batch.candidates.forEach((s) => batch.record(s))
  const remaining = all.filter((row) => row !== batch.candidates.at(-1))
  const next = gmailReplySweep(remaining, batch.cursor()).select(refs)
  assert.deepEqual(next.candidates.slice(0, 3), [all[10], all[11], all[0]])
  const changed = gmailReplySweep(all, null).select([{ ...refs[0]!, historyId: '1' }])
  const retry = gmailReplySweep(all, changed.cursor()).select([{ ...refs[0]!, historyId: '1' }])
  assert.ok(retry.candidates.includes(all[0]!))
})
