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
    for (const s of sweep.backfill) {
      sweep.visitBackfill(s)
      backfilled.add(s.id)
    }
    const batch = sweep.select(refs)
    assert.ok(batch.candidates.length <= 16)
    for (const stream of batch.candidates) {
      if (recent.includes(stream)) inboxReads += 1
      else probed.add(stream.id)
      batch.visit(stream)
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
  for (const s of batch.candidates) {
    batch.visit(s)
    batch.record(s)
  }
  const remaining = all.filter((row) => row !== batch.candidates.at(-1))
  const next = gmailReplySweep(remaining, batch.cursor()).select(refs)
  assert.deepEqual(next.candidates.slice(0, 3), [all[10], all[11], all[0]])
  const changed = gmailReplySweep(all, null).select([{ ...refs[0]!, historyId: '1' }])
  const retry = gmailReplySweep(all, changed.cursor()).select([{ ...refs[0]!, historyId: '1' }])
  assert.ok(retry.candidates.includes(all[0]!))
})

test('a failed row moves behind unvisited changes but is never acknowledged', () => {
  const all = streams(14, 'inbox')
  const refs = all.map((s) => ({ id: s.externalStreamId, historyId: '1' }))
  const page = gmailReplySweep(all, null).select(refs)
  page.visit(all[0]!)
  page.record(all[0]!)
  page.visit(all[1]!)
  const next = gmailReplySweep(all, page.cursor()).select(refs)
  assert.deepEqual(next.candidates, all.slice(2, 12))
  for (const s of next.candidates) {
    next.visit(s)
    next.record(s)
  }
  assert.deepEqual(gmailReplySweep(all, next.cursor()).select(refs).candidates, [all[12], all[13], all[1]])
})

test('invalid state is rebuilt and an oversized inbox index cannot overflow the next cursor', () => {
  const all = streams(55, 'inbox')
  const refs = all.map((s) => ({ id: s.externalStreamId, historyId: '1' }))
  for (const invalid of ['{', '{"version":2}', 'old-position']) {
    let cursor = invalid
    for (let i = 0; i < 6; i++) {
      const page = gmailReplySweep(all, cursor).select(refs)
      for (const s of page.candidates) {
        page.visit(s)
        page.record(s)
      }
      cursor = page.cursor()
    }
    assert.equal(JSON.parse(cursor).seen.length, 50)
    assert.ok(gmailReplySweep(all, cursor).select(refs).candidates.every((s) => all.indexOf(s) >= 50))
  }
})
