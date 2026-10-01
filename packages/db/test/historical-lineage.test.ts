import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { solveHistoricalLineage, type LineageAudience, type LineageOwner,
  type LineageRow, type LineageReason } from '../scripts/lineage/solve.js'
import { parseHistoricalSnapshotRow, toLineageRow, type OfflineRegistry } from '../scripts/lineage/snapshot.js'
import { historicalNativeError } from './helpers/historical-native-error.js'

const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const ownerA = Object.freeze({ organizationId: 'original-org', teamId: 'A' })
const ownerB = Object.freeze({ organizationId: 'original-org', teamId: 'B' })
const row = (key: string, options: { owner?: LineageOwner; sources?: string[]; audience?: LineageAudience
  refusals?: LineageReason[] } = {}): LineageRow => ({ key, revisionDigest: digest(`revision:${key}`),
  roots: options.owner ? [{ kind: 'canonical_real_team', owner: options.owner, proofDigest: digest(`proof:${key}`) }] : [],
  sources: options.sources ?? [], audience: options.audience ?? 'inherited', refusals: options.refusals ?? [] })
const decisions = (rows: LineageRow[]) =>
  new Map(solveHistoricalLineage(rows).map((decision) => [decision.key, decision]))

test('historical diagnostics retain only fixed native refusal reasons and approved function frames', () => {
  const error = historicalNativeError({ code: 'P0001', message: 'BOARD_ARCHIVED', routine: 'exec_stmt_raise',
    detail: 'private-row-value', query: 'private-sql', parameters: ['private-parameter'],
    where: 'SQL statement "private-sql"\nPL/pgSQL function protect_archived_board_tasks() line 9 at RAISE\n'
      + 'PL/pgSQL function security.offline_stamp_activation_row(uuid,text) line 7 at SQL statement' })
  assert.equal(error.message, 'Original offline source operation refused (code=P0001; routine=exec_stmt_raise; '
    + 'reason=BOARD_ARCHIVED; function=public.protect_archived_board_tasks; '
    + 'function=security.offline_stamp_activation_row).')
  assert.equal(error.cause, undefined)
  const unproved = historicalNativeError({ code: 'P0001', schema: 'unsafe value',
    message: 'BOARD_ARCHIVED private-row-value',
    where: 'PL/pgSQL function unknown_private_row_name() line 1 at RAISE' })
  assert.equal(unproved.message, 'Original offline source operation refused (code=P0001).')
  assert.equal(historicalNativeError({ code: 'P0001', where: 'x'.repeat(8193) }).message,
    'Original offline source operation refused (code=P0001).')
})

test('offline historical ownership remains conjunctive across roots, source cycles and private audiences', async (t) => {
  await t.test('safe descendants retain their original root once and input order does not affect the preview', () => {
    const inputs = [row('message', { sources: ['thread'] }), row('project', { owner: ownerA }),
      row('thread', { sources: ['project'] }), row('B', { owner: ownerB })]
    const before = JSON.stringify(inputs), result = solveHistoricalLineage(inputs)
    assert.deepEqual(result, solveHistoricalLineage([...inputs].reverse()))
    assert.equal(JSON.stringify(inputs), before)
    const message = result.find((item) => item.key === 'message')!
    assert.equal(message.disposition, 'eligible'); assert.deepEqual(message.owner, ownerA)
    assert.deepEqual(message.rootProofDigests, [digest('proof:project')])
    assert.equal(Object.isFrozen(message), true); assert.equal(Object.isFrozen(message.owner), true)
  })
  await t.test('conflicting direct and parent evidence quarantines the row and all derived descendants', () => {
    const result = decisions([row('A', { owner: ownerA }), row('B', { owner: ownerB }),
      row('mixed', { owner: ownerA, sources: ['A', 'B'] }), row('cache', { sources: ['mixed'] }),
      row('export', { sources: ['cache'] })])
    assert.ok(result.get('mixed')!.reasons.includes('OWNER_CONFLICT'))
    for (const key of ['mixed', 'cache', 'export']) {
      assert.equal(result.get(key)!.disposition, 'quarantine'); assert.equal(result.get(key)!.owner, null)
    }
    assert.ok(result.get('export')!.reasons.includes('SOURCE_QUARANTINED'))
  })
  await t.test('a rooted consistent component works and an unrooted cycle cannot establish an owner', () => {
    const result = decisions([row('rooted-page', { owner: ownerA, sources: ['version'] }),
      row('version', { sources: ['rooted-page'] }), row('unrooted-page', { sources: ['unrooted-version'] }),
      row('unrooted-version', { sources: ['unrooted-page'] }), row('chunk', { sources: ['unrooted-version'] })])
    for (const key of ['rooted-page', 'version']) {
      assert.equal(result.get(key)!.disposition, 'eligible')
      assert.deepEqual(result.get(key)!.component, ['rooted-page', 'version'])
    }
    assert.ok(result.get('unrooted-page')!.reasons.includes('ROOT_UNPROVEN'))
    assert.equal(result.get('chunk')!.disposition, 'quarantine')
  })
  await t.test('every present source is necessary even when a row already carries a local-looking root', () => {
    const result = decisions([row('orphan', { owner: ownerA, sources: ['missing'] }),
      row('consumer', { owner: ownerA, sources: ['orphan'] })])
    assert.ok(result.get('orphan')!.reasons.includes('SOURCE_MISSING'))
    assert.equal(result.get('consumer')!.disposition, 'quarantine')
  })
  await t.test('existing owner fields constrain the actual root without proving a root themselves', () => {
    const retained = row('retained', { sources: ['A'] }), contradictory = row('contradictory', { sources: ['A'] })
    const result = decisions([row('A', { owner: ownerA }),
      { ...retained, ownerConstraint: ownerA }, { ...contradictory, ownerConstraint: ownerB },
      { ...row('label-only'), ownerConstraint: ownerA }])
    assert.equal(result.get('retained')!.disposition, 'eligible')
    assert.ok(result.get('contradictory')!.reasons.includes('OWNER_CONFLICT'))
    assert.ok(result.get('label-only')!.reasons.includes('ROOT_UNPROVEN'))
  })
  await t.test('private source audience survives inheritance and cannot become Team shared through a summary', () => {
    const result = decisions([row('source', { owner: ownerA, audience: { userId: 'original-person' } }),
      row('private-version', { sources: ['source'] }), row('shared-summary', { audience: 'team', sources: ['source'] }),
      row('materialized-guidance', { sources: ['shared-summary'] })])
    assert.equal(result.get('private-version')!.privateUserId, 'original-person')
    assert.equal(result.get('private-version')!.disposition, 'eligible')
    assert.ok(result.get('shared-summary')!.reasons.includes('PRIVATE_AUDIENCE_NOT_PRESERVED'))
    assert.equal(result.get('materialized-guidance')!.disposition, 'quarantine')
  })
  await t.test('another private principal and an owner conflict inside the same cycle refuse', () => {
    const result = decisions([row('left', { owner: ownerA, sources: ['right'], audience: { userId: 'person-A' } }),
      row('right', { owner: ownerB, sources: ['left'], audience: { userId: 'person-B' } })])
    for (const key of ['left', 'right']) {
      assert.ok(result.get(key)!.reasons.includes('OWNER_CONFLICT'))
      assert.ok(result.get(key)!.reasons.includes('PRIVATE_SOURCE_CONFLICT'))
    }
  })
  await t.test('unproved JSON/cache provenance or a failed parent equation propagates without inventing a source', () => {
    const result = decisions([row('source', { owner: ownerA }),
      row('cache', { owner: ownerA, sources: ['source'], refusals: ['SOURCE_PROVENANCE_UNPROVEN'] }),
      row('parent-mismatch', { owner: ownerA, refusals: ['PARENT_EQUATION_REFUSED'] }),
      row('dependent', { sources: ['cache', 'parent-mismatch'] })])
    for (const key of ['cache', 'parent-mismatch', 'dependent']) assert.equal(result.get(key)!.disposition, 'quarantine')
    assert.deepEqual(result.get('dependent')!.reasons, ['SOURCE_QUARANTINED'])
  })
  await t.test('duplicate locators, incomplete fingerprints and empty original owners refuse the snapshot', () => {
    assert.throws(() => solveHistoricalLineage([row('duplicate'), row('duplicate')]))
    assert.throws(() => solveHistoricalLineage([{ ...row('bad'), revisionDigest: 'unverified' }]))
    assert.throws(() => solveHistoricalLineage([row('bad-root', { owner: { organizationId: 'org', teamId: '' } })]))
  })
  await t.test('a long source cycle is iterative and retains its one independently proved original root', () => {
    const size = 12_000
    const inputs = Array.from({ length: size }, (_, index) => row(`row-${index}`, {
      ...(index === 0 ? { owner: ownerA } : {}), sources: [`row-${(index + 1) % size}`],
    }))
    const result = solveHistoricalLineage(inputs)
    assert.equal(result.length, size); assert.equal(result.every((item) => item.disposition === 'eligible'), true)
    assert.deepEqual(result[0]!.owner, ownerA)
  })
  await t.test('native snapshot order stays signed while set-valued graph comparisons remain order independent', () => {
    const tables = ['messages', 'agents', 'agent_bindings', 'threads']
    const registry: OfflineRegistry = { digest: digest('frozen registry'), tables, preservedColumns: new Map() }
    const sources = ['threads', 'agents', 'agent_bindings'].map((table) => `${table}:${digest(table)}`)
    const native = { key: `messages:${digest('child')}`, revisionDigest: digest('native revision'),
      preservedDigest: digest('original bytes'), state: 'sealed', organizationId: null, teamId: null,
      privateUserId: null, audienceType: 'inherited', sources, roots: [], refusals: [] }
    const before = JSON.stringify(native), parsed = parseHistoricalSnapshotRow(native, registry)
    assert.deepEqual(parsed.sources, sources)
    assert.equal(JSON.stringify(native), before)
    const original = JSON.stringify(parsed)
    const graph = toLineageRow(parsed)
    assert.deepEqual(graph.sources, [...sources].sort())
    assert.equal(JSON.stringify(parsed), original)
    const parents = sources.map((key) => row(key, { owner: ownerA, audience: { userId: 'original-person' } }))
    const result = solveHistoricalLineage([...parents, graph])
    for (const permutation of [sources, [...sources].reverse(), [sources[1]!, sources[2]!, sources[0]!]]) {
      const alternate = parseHistoricalSnapshotRow({ ...native, sources: permutation }, registry)
      assert.deepEqual(alternate.sources, permutation)
      assert.deepEqual(solveHistoricalLineage([...parents, toLineageRow(alternate)]), result)
      const conflicting = [{ ...parents[0]!, roots: row(parents[0]!.key, { owner: ownerB }).roots },
        ...parents.slice(1)]
      const rejected = solveHistoricalLineage([...conflicting, toLineageRow(alternate)])
        .find((item) => item.key === native.key)!
      assert.equal(rejected.disposition, 'quarantine'); assert.ok(rejected.reasons.includes('OWNER_CONFLICT'))
      const privateConflict = [{ ...parents[0]!, audience: { userId: 'another-person' } }, ...parents.slice(1)]
      assert.ok(solveHistoricalLineage([...privateConflict, toLineageRow(alternate)])
        .find((item) => item.key === native.key)!.reasons.includes('PRIVATE_SOURCE_CONFLICT'))
    }
    assert.equal(result.find((item) => item.key === native.key)!.privateUserId, 'original-person')
    assert.equal(parsed.revisionDigest, native.revisionDigest)
    assert.equal(parsed.preservedDigest, native.preservedDigest)
    for (const rejected of [[...sources, sources[0]!], [`unknown_table:${digest('unknown')}`],
      ['agents:invalid'], Array.from({ length: 10_001 }, () => sources[0]!)]) {
      assert.throws(() => parseHistoricalSnapshotRow({ ...native, sources: rejected }, registry))
    }
    assert.throws(() => parseHistoricalSnapshotRow({ ...native,
      sources: ['missing:Original.edge', 'missing:Original.edge'] }, registry))
  })
})
