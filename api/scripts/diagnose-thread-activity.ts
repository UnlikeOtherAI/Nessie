import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { freemem, hostname, platform, totalmem } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { Pool } from 'pg'
import { createDatabaseMeasurement } from '../../admin/e2e/interface-performance/harness/database-measurement.mjs'
import { listThreadActivity } from '../src/services/thread-activity.js'
import { exhaustiveThreadActivity } from '../test/support/thread-activity-exhaustive-oracle.js'
import { seedThreadActivityPerformance } from '../test/support/thread-activity-performance-fixture.js'
import { assertRichActivity } from '../test/support/thread-activity-rich-oracle.js'

const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), 'Use an absolute durable evidence directory')
const directory = resolve(values.evidence)
assert.ok(!directory.replaceAll('\\', '/').includes('/.worktrees/'))
assert.ok(process.env.DATABASE_URL, 'Privately export DB07')
assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_07')
await mkdir(directory, { recursive: true })
const raw = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
const measurement = createDatabaseMeasurement(raw)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
type Statement = { query: string; params: unknown[]; duration: number; fingerprint: string }
let statements: Statement[] | null = null
raw.$on('query', (event) => {
  if (statements && !event.query.includes('interface_perf_')) {
    statements.push({ query: event.query, params: JSON.parse(event.params),
      duration: event.duration, fingerprint: digest(event.query) })
  }
})
let materialized = { topLevelRows: 0, bodies: 0, contentBytes: 0 }
const countBodies = (value: unknown): void => {
  if (!value || typeof value !== 'object' || value instanceof Date) return
  if (Array.isArray(value)) { value.forEach(countBodies); return }
  const row = value as Record<string, unknown>
  if (typeof row.content === 'string') {
    materialized.bodies += 1
    materialized.contentBytes += Buffer.byteLength(row.content)
  }
  Object.values(row).forEach(countBodies)
}
const prisma = raw.$extends({ query: { $allOperations: async ({ args, query }) => {
  const result = await query(args)
  if (Array.isArray(result)) materialized.topLevelRows += result.length
  countBodies(result)
  return result
} } }) as unknown as PrismaClient

type Activity = Awaited<ReturnType<typeof exhaustiveThreadActivity>>
const oldMessage = (message: Activity['data']['items'][number]['root']) => ({
  id: message.id, content: message.content, createdAt: message.createdAt, agentId: message.agentId,
  author: message.author ? { id: message.author.id, displayName: message.author.displayName,
    avatarUrl: message.author.avatarUrl, avatarAttachmentId: message.author.avatarAttachmentId } : undefined,
})
// Every field of the frozen wire record, including actual root/latest bodies and authors.
// New rich fields have a separate exhaustive JavaScript assertion outside measured reads.
const comparable = (result: Activity) => JSON.stringify({
  data: { unreadTotal: result.data.unreadTotal, items: result.data.items.map((row) => ({
    rootMessageId: row.rootMessageId, threadId: row.threadId, threadTitle: row.threadTitle,
    threadAgentId: row.threadAgentId, channelId: row.channelId, channelLabel: row.channelLabel,
    root: oldMessage(row.root), latestReply: oldMessage(row.latestReply),
    replyCount: row.replyCount, unread: row.unread,
  })) }, meta: result.meta,
})
const report = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
  tree: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8', windowsHide: true }).trim(),
  frozenRevision: '95fa0a3860ed4042a13acb3bb8db8541eb920fee',
  frozenOracleSha256: digest(await readFile(resolve('api/test/support/thread-activity-exhaustive-oracle.ts'), 'utf8')),
  method: 'Descriptive SQL diagnosis, not accepted latency: '
    + '3 alternating pairs per exact role/limit/statistics cell',
  denominator: 'Each run is one full frozen or candidate list service request '
    + 'with identical inputs, no HTTP/card requests',
  planBoundary: 'EXPLAIN uses a separate pg connection and the same SQL/bindings; not a claim about cached plan reuse',
  parameters: 'Bound parameters stay in memory only; plans redact synthetic UUIDs; '
    + 'no database URL or credentials saved',
  materialization: 'Top-level rows returned across Prisma operations; '
    + 'recursive content-bearing message records/UTF-8 bytes',
  host: { hostname: hostname(), platform: platform(), freeMemory: freemem(), totalMemory: totalmem(),
    loadBoundary: 'Accompanying host/VM probe required; external compiler overlap is descriptive only' },
  statisticsBoundary: 'Before/after explicit ANALYZE; autovacuum/statistics are not disabled',
  settings: null as unknown, pairs: 3, warmups: 0, runs: [] as unknown[], phases: [] as unknown[], status: 'running',
}
const started = performance.now()
const persist = () => writeFile(resolve(directory, 'thread-activity-diagnosis.json'), JSON.stringify(report, null, 2))
const phase = async (name: string) => {
  const event = { name, at: new Date().toISOString(), elapsedMs: performance.now() - started }
  report.phases.push(event)
  console.log(JSON.stringify(event))
  await persist()
}
const analyze = () => raw.$executeRawUnsafe(
  'ANALYZE messages, message_basis_scopes, message_disclosure_sources, disclosure_grants, scope_disclosure_grants, '
  + 'message_thread_follows, message_conversation_read_states, thread_read_states, channels, threads, projects, '
  + 'teams, organization_members, channel_members, team_members',
)
const sqlCatalog = new Set<string>()
const redactPlan = (value: unknown) => JSON.parse(JSON.stringify(value).replace(
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<fixture-uuid>',
)) as unknown
const saveStatements = async (events: Statement[], cell: string, explain: boolean) => {
  const grouped = new Map<string, { statement: Statement; count: number; totalMs: number; maxMs: number }>()
  for (const statement of events) {
    const group = grouped.get(statement.fingerprint)
    if (group) {
      group.count += 1
      group.totalMs += statement.duration
      group.maxMs = Math.max(group.maxMs, statement.duration)
    } else grouped.set(statement.fingerprint, { statement, count: 1,
      totalMs: statement.duration, maxMs: statement.duration })
    if (!sqlCatalog.has(statement.fingerprint)) {
      await writeFile(resolve(directory, statement.fingerprint + '.sql'), statement.query)
      sqlCatalog.add(statement.fingerprint)
    }
  }
  const ordered = [...grouped.values()].sort((a, b) => b.totalMs - a.totalMs)
  const selected = new Set(ordered.slice(0, 3).map((row) => row.statement.fingerprint))
  for (const row of ordered) {
    if (row.statement.query.includes('WITH readable_messages')
      || row.statement.query.includes('AS participants')
      || row.statement.query.includes('SELECT m.id FROM messages m JOIN threads')) {
      selected.add(row.statement.fingerprint)
    }
  }
  const summaries = []
  for (const row of ordered) {
    let planFile: string | null = null
    if (explain && selected.has(row.statement.fingerprint)
      && /^\s*(SELECT|WITH)\b/i.test(row.statement.query)) {
      planFile = cell + '-' + row.statement.fingerprint.slice(0, 12) + '-plan.json'
      await phase('EXPLAIN ' + cell + ' ' + row.statement.fingerprint.slice(0, 12))
      // pg uses the statement's own PostgreSQL parameter inference (including UUID/array/timestamp types).
      // No SQL interpolation or session settings; execute the exact captured SELECT with bound values.
      const plan = await pool.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + row.statement.query,
        row.statement.params)
      await writeFile(resolve(directory, planFile), JSON.stringify(redactPlan(plan.rows), null, 2))
    }
    summaries.push({ fingerprint: row.statement.fingerprint, count: row.count,
      totalDurationMs: row.totalMs, maxDurationMs: row.maxMs, planFile })
  }
  return summaries
}
try {
  report.settings = (await pool.query(`SELECT version(), current_setting('jit') AS jit,
    current_setting('jit_above_cost') AS jit_above_cost,
    current_setting('jit_inline_above_cost') AS jit_inline_above_cost,
    current_setting('jit_optimize_above_cost') AS jit_optimize_above_cost,
    current_setting('plan_cache_mode') AS plan_cache_mode`)).rows[0]
  for (const size of ['full', 'tiny'] as const) {
    await phase('seed ' + size)
    const fixture = await seedThreadActivityPerformance(prisma, size === 'full'
      ? {} : { roots: 2, replies: 8, restricted: false })
    try {
      for (const statistics of ['before-analyze', 'after-analyze'] as const) {
        if (statistics === 'after-analyze') { await phase('ANALYZE ' + size); await analyze() }
        const roles = size === 'full' ? ['member', 'admin'] as const : ['member'] as const
        const limits = size === 'full' ? [1, 25] : [25]
        for (const role of roles) for (const limit of limits) {
          const input = { ...fixture.input, userId: fixture.users[role === 'member' ? 0 : 1]!.id, limit }
          for (let pair = 0; pair < 3; pair += 1) {
            let expected: string | undefined
            const variants = pair % 2 === 0 ? ['frozen', 'candidate'] as const : ['candidate', 'frozen'] as const
            for (const variant of variants) {
              const cell = [size, statistics, role, limit, pair, variant].join('-')
              await phase('request ' + cell)
              materialized = { topLevelRows: 0, bodies: 0, contentBytes: 0 }
              const events: Statement[] = []
              statements = events
              let measured
              try {
                measured = await measurement.measure(() => variant === 'frozen'
                  ? exhaustiveThreadActivity(prisma, input) : listThreadActivity(prisma, input))
              } finally { statements = null }
              assert.equal(events.length, measured.measurement.queryCount, 'Only marker-free actual query events')
              const projected = comparable(measured.value)
              if (expected === undefined) expected = projected
              else assert.equal(projected, expected, 'Every frozen wire field must match for the same service request')
              const run = { cell, size, statistics, role, limit, pair, variant, fixture: fixture.counts,
                semanticHash: digest(projected), responseBytes: Buffer.byteLength(JSON.stringify(measured.value)),
                rows: measured.value.data.items.length, ...materialized,
                elapsedMs: measured.measurement.elapsedMs, queryCount: measured.measurement.queryCount,
                queryDurationMs: measured.measurement.queryDurationMs, statements: [] as unknown[] }
              report.runs.push(run)
              await persist()
              run.statements = await saveStatements(events, cell, pair === 0)
              await persist()
              if (variant === 'candidate' && pair === 0) {
                await phase('unmeasured rich oracle ' + cell)
                await assertRichActivity(prisma, input,
                  measured.value as Awaited<ReturnType<typeof listThreadActivity>>)
              }
            }
          }
        }
      }
    } finally { await phase('cleanup ' + size); await fixture.cleanup() }
  }
  report.status = 'complete'
} catch (error) {
  report.status = 'failed'
  await phase('failed: ' + (error instanceof Error ? error.message : String(error)))
  throw error
} finally {
  await persist()
  await Promise.all([raw.$disconnect(), pool.end()])
}
