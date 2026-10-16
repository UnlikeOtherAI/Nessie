import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname, loadavg, totalmem, freemem, platform } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { createDatabaseMeasurement } from '../../admin/e2e/interface-performance/harness/database-measurement.mjs'
import { exhaustiveThreadActivity } from '../test/support/thread-activity-exhaustive-oracle.js'
import { seedThreadActivityPerformance } from '../test/support/thread-activity-performance-fixture.js'
import { listThreadActivity, summarizeThreadActivity } from '../src/services/thread-activity.js'
import { summarizeUnreadDirectMessages } from '../src/services/unread-direct-message-summary.js'

const { values } = parseArgs({ options: { evidence: { type: 'string' }, samples: { type: 'string', default: '30' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), '--evidence must be an absolute directory outside worktrees')
const directory = resolve(values.evidence)
assert.ok(!directory.replaceAll('\\', '/').includes('/.worktrees/'))
const samples = Number(values.samples)
assert.ok(Number.isInteger(samples) && samples >= 30)
assert.ok(process.env.DATABASE_URL, 'Export the dedicated PERF-03 database privately')
const database = new URL(process.env.DATABASE_URL)
assert.equal(database.pathname.slice(1), 'nessie_interface_perf_20261016_03', 'Use the dedicated PERF-03 database')
await mkdir(directory, { recursive: true })
const raw = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
const measurement = createDatabaseMeasurement(raw)
let materialized = { bodies: 0, bodyBytes: 0 }
const bodies = (value: unknown): void => {
  if (!value || typeof value !== 'object' || value instanceof Date) return
  if (Array.isArray(value)) { value.forEach(bodies); return }
  const row = value as Record<string, unknown>
  if (typeof row.content === 'string') { materialized.bodies += 1; materialized.bodyBytes += Buffer.byteLength(row.content) }
  Object.values(row).forEach(bodies)
}
const prisma = raw.$extends({ query: { $allOperations: async ({ args, query }) => {
  const result = await query(args)
  bodies(result)
  return result
} } }) as unknown as PrismaClient
const plans = new Map<string, { query: string; params: unknown[] }>()
const analyzeFixture = () => raw.$executeRawUnsafe(`ANALYZE messages, message_basis_scopes,
  message_disclosure_sources, disclosure_grants, scope_disclosure_grants, message_thread_follows,
  message_conversation_read_states, thread_read_states, channels, threads, projects, teams,
  organization_members, channel_members, team_members`)
raw.$on('query', (event) => {
  const kind = event.query.includes('WITH readable_messages') ? 'activity-aggregate'
    : event.query.includes('AS participants') ? 'bounded-preview-participants'
      : event.query.includes('SELECT m.id FROM messages m JOIN threads') ? 'grant-candidates' : null
  if (kind && !plans.has(kind)) plans.set(kind, { query: event.query, params: JSON.parse(event.params) })
})
const report = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
  tree: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8', windowsHide: true }).trim(),
  referenceRevision: '95fa0a3860ed4042a13acb3bb8db8541eb920fee',
  method: 'Frozen exhaustive activity service and candidate service, real PostgreSQL, same process/runtime/fixture; not HTTP latency',
  host: { hostname: hostname(), platform: platform(), load: platform() === 'win32' ? null : loadavg(),
    totalMemory: totalmem(), freeMemory: freemem(),
    loadNote: platform() === 'win32' ? 'Windows CPU/process probe must accompany these samples.' : null },
  databaseTransport: database.port === '52294' ? 'Scoped SSH reverse forward to the existing PostgreSQL server' : 'Direct',
  statistics: 'ANALYZE on dedicated fixture tables after each seed, before warm-ups/counts',
  warmups: 5, samplesPerVariant: samples, results: [] as unknown[],
  restrictedWork: null as unknown,
}
try {
  for (const rows of [1, 25]) {
    const fixture = await seedThreadActivityPerformance(prisma, { roots: rows, replies: 400, bodyBytes: 3800, restricted: false })
    try {
      await analyzeFixture()
      const input = { ...fixture.input, limit: 25 }
      const reads = { exhaustive: () => exhaustiveThreadActivity(prisma, input), candidate: () => listThreadActivity(prisma, input) }
      for (let index = 0; index < 5; index += 1) for (const read of Object.values(reads)) await read()
      const runs: unknown[] = []
      for (let sample = 0; sample < samples; sample += 1) {
        for (const variant of sample % 2 === 0 ? ['exhaustive', 'candidate'] as const : ['candidate', 'exhaustive'] as const) {
          materialized = { bodies: 0, bodyBytes: 0 }
          const result = await measurement.measure(reads[variant])
          const { queries: _queries, ...counts } = result.measurement
          runs.push({ variant, sample, ...counts, ...materialized,
            responseBytes: Buffer.byteLength(JSON.stringify(result.value)),
            rows: result.value.data.items.length, unreadTotal: result.value.data.unreadTotal })
        }
      }
      const threadSummary = await measurement.measure(() => summarizeThreadActivity(prisma, input))
      const dmSummary = await measurement.measure(() => summarizeUnreadDirectMessages(prisma, input))
      report.results.push({ fixture: fixture.counts, inboxRows: rows, runs,
        summaries: {
          thread: { ...threadSummary.value, bytes: Buffer.byteLength(JSON.stringify(threadSummary.value)),
            queryCount: threadSummary.measurement.queryCount },
          dm: { ...dmSummary.value, bytes: Buffer.byteLength(JSON.stringify(dmSummary.value)),
            queryCount: dmSummary.measurement.queryCount },
        } })
      for (const [name, statement] of plans) {
        const plan = await raw.$queryRawUnsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.query}`, ...statement.params)
        await writeFile(resolve(directory, `rows-${rows}-${name}-plan.json`), JSON.stringify(plan, null, 2))
      }
      plans.clear()
    } finally { await fixture.cleanup() }
  }
  const restricted = await seedThreadActivityPerformance(prisma, { roots: 25, replies: 240 })
  try {
    await analyzeFixture()
    const input = { ...restricted.input, limit: 25 }
    const runs = []
    let expected: string | undefined
    for (const [variant, read] of [
      ['exhaustive', () => exhaustiveThreadActivity(prisma, input)],
      ['candidate', () => listThreadActivity(prisma, input)],
    ] as const) {
      materialized = { bodies: 0, bodyBytes: 0 }
      const result = await measurement.measure(read)
      const comparable = JSON.stringify({ unreadTotal: result.value.data.unreadTotal,
        rows: result.value.data.items.map((row) => [row.rootMessageId, row.latestReply.id, row.replyCount, row.unread]) })
      if (expected) assert.equal(comparable, expected)
      else expected = comparable
      runs.push({ variant, queryCount: result.measurement.queryCount, ...materialized,
        rows: result.value.data.items.length })
    }
    report.restrictedWork = { fixture: restricted.counts, runs, samplesPerVariant: 1,
      method: 'Structural query/materialization comparison only; not a latency sample' }
    for (const [name, statement] of plans) {
      const plan = await raw.$queryRawUnsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.query}`, ...statement.params)
      await writeFile(resolve(directory, `grant-bearing-${name}-plan.json`), JSON.stringify(plan, null, 2))
    }
  } finally { await restricted.cleanup() }
  await writeFile(resolve(directory, 'database-measurements.json'), JSON.stringify(report, null, 2))
  console.log(`Saved real database measurements to ${directory}`)
} finally { await raw.$disconnect() }
