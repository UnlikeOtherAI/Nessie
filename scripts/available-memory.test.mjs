import assert from 'node:assert/strict'
import test from 'node:test'

import { availableFromVmStat, availableMemoryBytes } from './available-memory.mjs'

const vmStat = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    16360.
Pages active:                                 354294.
Pages inactive:                               350457.
Pages speculative:                              2558.
Pages throttled:                                   0.
Pages wired down:                             246919.
Pages purgeable:                                 469.
`

test('macOS counts free, inactive, speculative and purgeable pages, not free pages alone', () => {
  const expected = (16360 + 350457 + 2558 + 469) * 16384
  assert.equal(availableFromVmStat(vmStat), expected)
  assert.equal(availableMemoryBytes({ platform: 'darwin', readVmStat: () => vmStat }), expected)
  // Active and wired pages are in use and are never counted.
  assert.ok(expected < (16360 + 350457 + 2558 + 469 + 354294) * 16384)
})

test('a vm_stat output missing a field refuses rather than guessing', () => {
  assert.throws(() => availableFromVmStat(vmStat.replace(/^Pages inactive:.*$/m, '')), /Pages inactive/)
  assert.throws(() => availableFromVmStat('no header'), /page size/)
})

test('Linux uses MemAvailable', () => {
  const meminfo = 'MemTotal:       16384000 kB\nMemFree:          200000 kB\nMemAvailable:    9000000 kB\n'
  assert.equal(availableMemoryBytes({ platform: 'linux', readMeminfo: () => meminfo }), 9000000 * 1024)
})
