import assert from 'node:assert/strict'
import test from 'node:test'
import { EMPTY_HISTORY, MAX_RECENT, recordPlace, recordRecent } from './navigation/history'

const channel = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('walks back over a system Back and drops what was ahead of a new place', () => {
  const a = recordPlace(EMPTY_HISTORY, '/channels', 'push')
  const b = recordPlace(a, '/projects', 'push')
  const back = recordPlace(b, '/channels', 'return')
  assert.deepEqual(back, { entries: ['/channels', '/projects'], index: 0 })
  assert.deepEqual(recordPlace(back, '/dev', 'push'), { entries: ['/channels', '/dev'], index: 1 })
  assert.deepEqual(recordPlace(b, '/comms', 'replace'), { entries: ['/channels', '/comms'], index: 1 })
})

test('keeps the latest conversations once each, newest first', () => {
  let recent: readonly string[] = []
  for (let n = 0; n <= MAX_RECENT; n += 1) recent = recordRecent(recent, `/channels/${channel(n)}`)
  recent = recordRecent(recent, `/channels/${channel(3)}`)
  assert.equal(recent.length, MAX_RECENT)
  assert.equal(recent[0], channel(3))
  assert.equal(recent.filter(id => id === channel(3)).length, 1)
  assert.equal(recordRecent(recent, '/projects'), recent)
})
