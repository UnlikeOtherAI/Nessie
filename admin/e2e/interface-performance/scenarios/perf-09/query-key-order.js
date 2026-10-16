import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { hashKey, QueryClient } from '@tanstack/react-query'
import { paginationKeys } from '../../../../src/lib/query-keys.ts'
import { REPO_ROOT } from '../../../navigation/lib/config.mjs'

// Explicit standalone experiment: never imported by the browser scenario runner.
const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), '--evidence needs an absolute durable directory')
assert.ok(relative(REPO_ROOT, values.evidence).startsWith('..'), 'Evidence must live outside this worktree')
assert.ok(!values.evidence.replaceAll('\\', '/').includes('/.worktrees/'), 'Evidence cannot live in another worktree')
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const first = { teamId: 'selected-team', status: 'active', q: 'fixture' }
const reordered = { q: 'fixture', status: 'active', teamId: 'selected-team' }
const canonical = params => JSON.stringify(Object.fromEntries(Object.entries(params)
  .sort(([a], [b]) => a.localeCompare(b))))
const queryString = params => new URLSearchParams(params).toString()
assert.equal(canonical(first), canonical(reordered))

const experiment = async serialize => {
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
  } })
  let reads = 0
  const read = async params => client.fetchQuery({
    queryKey: paginationKeys.page(['pagination-order-experiment'], serialize(params), undefined, 'forward', 25),
    queryFn: async () => { reads++; return { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } } },
  })
  try {
    await Promise.all([read(first), read(reordered)])
    const afterPermutation = reads
    await read({ ...first })
    return { transportReads: reads, afterPermutation, cacheEntries: client.getQueryCache().getAll().length,
      queryHashes: client.getQueryCache().getAll().map(query => query.queryHash) }
  } finally { client.clear() }
}

const before = await experiment(JSON.stringify)
const current = await experiment(params => hashKey([params]).slice(1, -1))
const control = await experiment(canonical)
assert.equal(before.transportReads, 2)
assert.equal(current.transportReads, 1)
assert.equal(control.transportReads, 1)
assert.equal(hashKey([{}]).slice(1, -1), JSON.stringify({}), 'unfiltered directory keys retain their stored format')
assert.equal(hashKey([{ q: undefined }]), hashKey([{}]), 'absent and undefined filters remain equivalent')
assert.equal(hashKey([{ at: new Date('2026-10-16T09:00:00Z') }]), hashKey([{ at: '2026-10-16T09:00:00.000Z' }]),
  'Date retains JSON timestamp semantics')
assert.notEqual(hashKey([{ ids: ['a', 'b'] }]), hashKey([{ ids: ['b', 'a'] }]), 'array order remains meaningful')
const report = { schemaVersion: 2, createdAt: new Date().toISOString(), host: hostname(), productRevision: revision,
  evaluatorRevision: revision, proof: 'actual-query-key-factory-and-react-query-cache-controlled-read', n: 1,
  fixture: { first, reordered, queryStrings: [queryString(first), queryString(reordered)] }, before, current, control,
  semantics: { undefinedEqualsAbsent: true, dateEqualsJsonTimestamp: true, arrayOrderPreserved: true },
  limitations: ['Uses the actual page-key factory with former JSON serialization and the admitted existing TanStack hash.',
    'This standalone driver has no mounted hook or HTTP server; pagination-list-ui.test.tsx supplies that separate proof.',
    'A constructed permutation proves avoidable duplicate cache reads, not its frequency in current product callers.',
    'The sorted serialization is only an experiment control; production uses TanStack hashKey, without changing server URLs.',
    'No latency claim.'] }
await mkdir(values.evidence, { recursive: true })
await writeFile(resolve(values.evidence, 'query-key-order.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log('PERF-09 query-key order: former 2 reads; current and sorted control 1 read (controlled case only)')
