import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { T3_FINITE_FRAGMENT_LIMITS, type T3FiniteFragment } from '@nessie/schemas/t3-session'
import { createT3FiniteAssembly } from '../src/t3-session/broker/finite-assembly.js'
import { validateT3FiniteFragment } from '../src/t3-session/broker/fragment-store.js'

function fragments(text = 'a'.repeat(T3_FINITE_FRAGMENT_LIMITS.bytes - 1) + '🙂原é'.repeat(250_000)) {
  const bytes = Buffer.from(text)
  const count = Math.ceil(bytes.length / T3_FINITE_FRAGMENT_LIMITS.bytes)
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const parts: T3FiniteFragment[] = Array.from({ length: count }, (_, index) => ({ version: 1, encoding: 'base64',
    digest, totalBytes: bytes.length, count, index, data: bytes.subarray(index * T3_FINITE_FRAGMENT_LIMITS.bytes,
      (index + 1) * T3_FINITE_FRAGMENT_LIMITS.bytes).toString('base64') }))
  return { bytes, parts }
}

test('finite assembly preserves Unicode split across byte boundaries and releases no partial result', () => {
  const f = fragments()
  const assembly = createT3FiniteAssembly()
  try {
    for (const part of f.parts) {
      const final = part.index === part.count - 1
      const result = assembly.accept(part, part.index, final)
      if (final) assert.deepEqual(result, f.bytes)
      else assert.equal(result, null)
    }
  } finally { assembly.dispose() }
  assert.equal(assembly.active, false)
})

test('gaps, duplicates, early final, changed transfer and corrupted bytes reject and erase partial assembly', () => {
  const { parts } = fragments()
  for (const change of ['gap', 'duplicate', 'digest', 'bytes', 'count', 'final'] as const) {
    const assembly = createT3FiniteAssembly()
    assembly.accept(parts[0]!, 0, false)
    const next = { ...parts[1]! }
    if (change === 'digest') next.digest = 'sha256:' + 'f'.repeat(64)
    if (change === 'bytes') next.data = 'AA=='
    if (change === 'count') next.count++
    assert.throws(() => assembly.accept(change === 'duplicate' ? parts[0]! : next,
      change === 'duplicate' ? 0 : change === 'gap' ? 2 : 1, change === 'final'))
    assert.equal(assembly.active, false)
  }
  const assembly = createT3FiniteAssembly()
  for (const part of parts.slice(0, -1)) assembly.accept(part, part.index, false)
  const last = parts.at(-1)!
  const altered = Buffer.from(last.data, 'base64'); altered[0] = altered[0]! ^ 1
  assert.throws(() => assembly.accept({ ...last, data: altered.toString('base64') }, last.index, true),
    { code: 'T3_FRAGMENT_DIGEST' })
  assert.equal(assembly.active, false)
})

test('declared size and canonical base64 are checked before a reassembly allocation', () => {
  const first = fragments().parts[0]!
  assert.throws(() => validateT3FiniteFragment({ ...first,
    totalBytes: T3_FINITE_FRAGMENT_LIMITS.totalBytes + 1 }, 0, false))
  assert.throws(() => validateT3FiniteFragment({ ...first, data: first.data + '\n' }, 0, false))
  const assembly = createT3FiniteAssembly()
  assembly.accept(first, 0, false)
  assembly.dispose(); assembly.dispose()
  assert.equal(assembly.accept(first, 0, false), null)
  assembly.dispose()
})
