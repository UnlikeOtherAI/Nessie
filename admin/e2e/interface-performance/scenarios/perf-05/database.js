import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { pathToFileURL } from 'node:url'
import { Prisma, PrismaClient } from '@prisma/client'
import { canUserReadRunDerivedRecord, createRunDerivedRecordReader } from '../../../../../packages/runtime/src/run-disclosure.ts'
import { loadUnreadCountsByThread } from '../../../../../packages/team-admin/src/message-unread.ts'
import { loadLastMessageAtByChannel } from '../../../../../packages/team-admin/src/channel-records.ts'
import { seedDirectoryBoardPerformance } from '../../../../../api/test/directory-board-performance-fixture.ts'
import { createDatabaseMeasurement } from '../../harness/database-measurement.mjs'
import { loadFrozenRunAlgorithm } from './frozen-algorithm.js'

const percentile = (values, fraction) => values.slice().sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1]
const summary = (values) => ({ n: values.length, median: percentile(values, 0.5), p95: percentile(values, 0.95) })
const json = (value) => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? Number(item) : item, 2)
/** Real isolated PostgreSQL work/count evaluation. Elapsed tunnel time is not API latency. */
export const runDatabaseEvaluation = async ({ evidence }) => {
  assert.ok(evidence && isAbsolute(evidence), 'Use an absolute durable evidence path')
  assert.ok(process.env.DATABASE_URL, 'Export the dedicated database privately')
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_05')
  const connection = new URL(process.env.DATABASE_URL)
  connection.searchParams.set('connection_limit', '4')
  connection.searchParams.set('pool_timeout', '60')
  const prisma = new PrismaClient({ datasources: { db: { url: connection.toString() } },
    log: [{ emit: 'event', level: 'query' }] })
  const meter = createDatabaseMeasurement(prisma)
  const frozen = await loadFrozenRunAlgorithm()
  let captured = []
  let capture = false
  prisma.$on('query', (event) => {
    if (capture && (event.query.includes('unread_count') || event.query.includes('last_message_at'))) {
      captured.push({ sql: event.query, params: JSON.parse(event.params) })
    }
  })
  const report = { schemaVersion: 1, host: hostname(), revision: execFileSync('git', ['rev-parse', 'HEAD'],
    { encoding: 'utf8' }).trim(), proof: 'real-postgres-service-read', recordedAt: new Date().toISOString(),
  tree: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim(),
  dirty: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
  buildMode: 'source-service-evaluation-with-built-workspace-dependencies',
  timingAcceptance: 'unreviewed; host and shared PostgreSQL load must qualify elapsed samples',
  connectionLimit: 4, frozenAlgorithm: frozen.provenance, channels: [], cards: [], indexes: [], limitations: [
    'Database transport uses the scoped Maxis-to-Minis SSH tunnel; elapsed client time is not API latency.',
    'SQL execution medians/p95 use five warmups and 30 alternating EXPLAIN ANALYZE samples per query pair.',
    'Card counts use one warmed sample per path. Pool acquisition probes are separate from query counts.',
    'Local-install service authorization; live UOA and HTTP admission are covered separately.',
    'Historical run metadata/basis algorithm executes frozen95fa source with current canonical authority leaves.',
    'Current scalar-v-batch counts are reported separately; neither run probe is historical HTTP timing.',
    'Pool probe measures transaction request to callback entry, including connection acquisition and the BEGIN roundtrip.',
  ] }
  const explain = (query) => prisma.$queryRawUnsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query.sql}`, ...query.params)
  const planOf = (result) => result[0]['QUERY PLAN'][0]
  const cleanups = []
  const persist = async () => {
    await mkdir(evidence, { recursive: true })
    await writeFile(resolve(evidence, 'database.json'), `${json(report)}\n`)
  }
  try {
    report.postgres = await prisma.$queryRawUnsafe('SELECT version() AS version, current_database() AS database')
    // Preserve earlier failed construction as evidence. This inventory is
    // descriptive, never a global count assertion or a request to purge it.
    report.preexistingFixtureOrganizations = await prisma.organization.findMany({
      where: { name: { startsWith: 'disclosure-org-' } },
      select: { id: true, name: true, _count: { select: { projects: true, members: true, channels: true } } },
      orderBy: { id: 'asc' },
    })
    for (const count of [50, 500]) {
      const s = await seedDirectoryBoardPerformance(prisma, count)
      cleanups.push(s.cleanup)
      const own = s.rows.filter((row) => row.kind !== 8)
      const runIds = own.map((row) => row.kind === 9 ? null : row.runId)
      const baseline = () => Promise.all(runIds.map((runId) => frozen.read(prisma, { ...s.viewer(), runId })))
      const scalar = () => Promise.all(runIds.map((runId) =>
        canUserReadRunDerivedRecord(prisma, { ...s.viewer(), runId })))
      const candidate = () => createRunDerivedRecordReader(prisma, s.viewer()).readMany(runIds)
      const expected = own.map((row) => [0, 2, 6, 9].includes(row.kind))
      for (const read of [baseline, candidate]) assert.deepEqual(await read(), expected)
      const before = await meter.measure(baseline)
      const currentScalar = await meter.measure(scalar)
      const after = await meter.measure(candidate)
      assert.deepEqual(before.value, after.value)
      assert.deepEqual(currentScalar.value, after.value)
      const foreignRuns = s.rows.filter((row) => row.kind === 8).map((row) => row.runId)
      const oldForeign = await Promise.all(foreignRuns.map((runId) => frozen.read(prisma, { ...s.viewer(), runId })))
      const newForeign = await createRunDerivedRecordReader(prisma, s.viewer()).readMany(foreignRuns)
      assert.ok(oldForeign.every(Boolean), 'the frozen reader lacks the selected-team run boundary')
      assert.ok(newForeign.every((value) => !value), 'the independent team oracle requires every foreign run to be absent')
      const probes = { baseline: [], candidate: [] }
      for (let sample = 0; sample < 5; sample++) for (const [name, read] of sample % 2
        ? [['candidate', candidate], ['baseline', baseline]] : [['baseline', baseline], ['candidate', candidate]]) {
        const reading = read()
        const started = performance.now()
        const acquiring = prisma.$transaction(async () => performance.now() - started)
        const [, wait] = await Promise.all([reading, acquiring])
        probes[name].push(wait)
      }
      report.cards.push({ count, comparedCards: own.length, distinctRuns: own.filter((row) => row.kind !== 9).length,
        foreignRunReferences: s.rows.filter((row) => row.kind === 8).length,
        foreignSourceCorrection: { expectedReadable: 0, frozenReadable: oldForeign.filter(Boolean).length,
          candidateReadable: newForeign.filter(Boolean).length },
        frozenMetadataAlgorithm: before.measurement, currentScalarCallShape: currentScalar.measurement,
        candidateBatch: after.measurement,
        poolAcquisitionProbeMs: { baseline: summary(probes.baseline), candidate: summary(probes.candidate) },
        decisionBytes: { baseline: Buffer.byteLength(JSON.stringify(before.value)),
          candidate: Buffer.byteLength(JSON.stringify(after.value)) } })
      if (count === 500) await investigateIndexes(prisma, s, report)
      await persist()
      console.log(`PERF-05 ${count} cards: SQL ${before.measurement.queryCount} -> ${after.measurement.queryCount}`)
    }
    const s = await seedDirectoryBoardPerformance(prisma, 50)
    cleanups.push(s.cleanup)
    const roots = Array.from({ length: 100 }, () => randomUUID())
    const start = new Date('2026-10-16T08:00:00Z')
    await prisma.message.createMany({ data: roots.map((id) => ({ id, threadId: s.threadId,
      role: 'user', userId: s.insiderId, content: 'Synthetic root', createdAt: start })) })
    for (const scale of [1000, 10000, 100000]) {
      const existing = scale === 1000 ? 0 : scale / 10
      await prisma.$executeRaw(Prisma.sql`
        INSERT INTO messages (id, thread_id, root_message_id, role, content, created_at)
        SELECT gen_random_uuid(), ${s.threadId}::uuid,
          (ARRAY[${Prisma.join(roots.map((id) => Prisma.sql`${id}::uuid`))}])[1 + (seq % 100)],
          'assistant', 'Synthetic historical reply', ${start}::timestamp + seq * interval '1 millisecond'
        FROM generate_series(${existing + 1}::int, ${scale}::int) seq
      `)
      const cursor = new Date(start.getTime() + scale * 0.99)
      await prisma.threadReadState.upsert({ where: { threadId_userId: { threadId: s.threadId, userId: s.outsiderId } },
        create: { threadId: s.threadId, userId: s.outsiderId, lastReadAt: cursor }, update: { lastReadAt: cursor } })
      for (const [index, rootMessageId] of roots.slice(0, 10).entries()) {
        const lastReadAt = new Date(start.getTime() + scale * (index === 0 ? 0.95 : 0.995))
        await prisma.messageConversationReadState.upsert({ where: {
          rootMessageId_userId: { rootMessageId, userId: s.outsiderId } },
        create: { rootMessageId, userId: s.outsiderId, lastReadAt }, update: { lastReadAt } })
      }
      await prisma.$executeRawUnsafe('ANALYZE messages')
      capture = true
      captured = []
      const oldCounts = await frozen.unread(prisma, [s.threadId], s.outsiderId)
      const oldActivity = await frozen.recency(prisma, [s.threadId])
      await meter.measure(async () => undefined)
      const beforeUnread = captured.find((query) => query.sql.includes('unread_count'))
      const beforeRecency = captured.find((query) => query.sql.includes('last_message_at'))
      captured = []
      const unread = await loadUnreadCountsByThread(prisma, [s.threadId], s.outsiderId)
      const recency = await loadLastMessageAtByChannel(prisma, [s.channelId], { includeDeleted: true })
      await meter.measure(async () => undefined)
      capture = false
      const afterUnread = captured.find((query) => query.sql.includes('unread_count'))
      const afterRecency = captured.find((query) => query.sql.includes('last_message_at'))
      assert.ok(beforeUnread && beforeRecency && afterUnread && afterRecency)
      assert.equal(oldCounts.get(s.threadId), unread.get(s.threadId))
      assert.equal(oldActivity.get(s.threadId), recency.get(s.channelId))
      const cell = { messages: scale + roots.length, rootOverrides: 10, unread: unread.get(s.threadId), queries: [] }
      for (const [name, beforeQuery, afterQuery] of [
        ['unread', beforeUnread, afterUnread],
        ['recency', beforeRecency, afterRecency],
      ]) {
        const times = { baseline: [], candidate: [] }
        const plans = {}
        for (let sample = -5; sample < 30; sample++) for (const [kind, query] of sample % 2
          ? [['candidate', afterQuery], ['baseline', beforeQuery]] : [['baseline', beforeQuery], ['candidate', afterQuery]]) {
          const plan = planOf(await explain(query))
          if (sample >= 0) times[kind].push(plan['Execution Time'])
          plans[kind] = plan
        }
        cell.queries.push({ name, sql: { baseline: beforeQuery.sql, candidate: afterQuery.sql }, plans,
          executionMs: { baseline: summary(times.baseline), candidate: summary(times.candidate) } })
      }
      report.channels.push(cell)
      await persist()
      console.log(`PERF-05 ${scale} history rows: cursor/recency equality and plans recorded`)
    }
  } finally {
    for (const cleanup of cleanups.reverse()) await cleanup()
    await persist()
    await prisma.$disconnect()
  }
}

const investigateIndexes = async (prisma, s, report) => {
  // A 500-card owning board must remain cheap when other projects have work.
  // Without background rows a table-wide scan over 501 tasks cannot reveal a
  // missing project-first index. These rows belong to the independent team.
  const backgroundTasks = 20_000
  for (let offset = 0; offset < backgroundTasks; offset += 1000) await prisma.task.createMany({
    data: Array.from({ length: 1000 }, () => ({ organizationId: s.organizationId,
      projectId: s.foreignProjectId, teamId: s.foreignTeamId, title: 'Synthetic independent-team background task',
      updatedAt: new Date('2026-10-16T08:00:00Z'), status: 'inbox' })),
  })
  const explicit = await prisma.board.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, name: 'Explicit performance board', position: 1 } })
  const sprint = await prisma.iteration.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, name: 'Performance sprint', position: 0 } })
  await prisma.task.updateMany({ where: { id: { in: s.rows.slice(0, 100).map((row) => row.id) } },
    data: { boardId: explicit.id } })
  await prisma.task.updateMany({ where: { id: { in: s.rows.slice(0, 25).map((row) => row.id) } },
    data: { iterationId: sprint.id } })
  await prisma.$executeRawUnsafe('ANALYZE tasks')
  const taskTableRows = Number((await prisma.$queryRawUnsafe('SELECT COUNT(*) AS rows FROM tasks'))[0].rows)
  const pool = (boardId, isDefault) => isDefault
    ? Prisma.sql`(board_id = ${boardId}::uuid OR board_id IS NULL)` : Prisma.sql`board_id = ${boardId}::uuid`
  const queries = [
    ['default including NULL', pool(s.board.id, true), Prisma.empty],
    ['explicit', pool(explicit.id, false), Prisma.empty],
    ['explicit sprint', pool(explicit.id, false), Prisma.sql`AND iteration_id = ${sprint.id}::uuid`],
    ['explicit no sprint', pool(explicit.id, false), Prisma.sql`AND iteration_id IS NULL`],
  ].map(([name, boardFilter, iteration]) => ({ name, query: Prisma.sql`
    SELECT * FROM tasks WHERE project_id = ${s.projectId}::uuid AND ${boardFilter} ${iteration}
    ORDER BY updated_at DESC, id DESC LIMIT 501
  ` }))
  const readPlans = async () => {
    const plans = []
    for (const { name, query } of queries) plans.push({ name, plan: (await prisma.$queryRawUnsafe(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query.text}`, ...query.values))[0]['QUERY PLAN'][0] })
    return plans
  }
  const writePlan = async () => {
    let result
    const rollback = new Error('perf05-owned-write-probe-rollback')
    try {
      await prisma.$transaction(async (tx) => {
        result = (await tx.$queryRaw(Prisma.sql`
          EXPLAIN (ANALYZE, BUFFERS, WAL, FORMAT JSON)
          UPDATE tasks SET updated_at = updated_at + interval '1 millisecond'
          WHERE id IN (${Prisma.join(s.rows.slice(0, 50).map((row) => Prisma.sql`${row.id}::uuid`))})
        `))[0]['QUERY PLAN'][0]
        throw rollback
      })
    } catch (error) { if (error !== rollback) throw error }
    return result
  }
  report.indexes.push({ candidate: 'existing indexes', plans: await readPlans(), taskRows: 501,
    independentTeamBackgroundTasks: backgroundTasks, actualTaskTableRows: taskTableRows,
    timestampUpdate50Rows: await writePlan() })
  const indexes = [
    ['perf05_candidate_project_recency', 'project_id, updated_at DESC, id DESC'],
    ['perf05_candidate_board_recency', 'board_id, updated_at DESC, id DESC'],
    ['perf05_candidate_board_iteration_recency', 'board_id, iteration_id, updated_at DESC, id DESC'],
  ]
  for (const [name, columns] of indexes) {
    try {
      const started = performance.now()
      const creation = await createIndexWithWriteProbe(prisma, { name, columns, taskId: s.rows[0].id })
      creation.totalElapsedIncludingSnapshotBarrierMs = performance.now() - started
      await prisma.$executeRawUnsafe('ANALYZE tasks')
      const size = await prisma.$queryRawUnsafe('SELECT pg_relation_size($1::regclass) AS bytes', name)
      report.indexes.push({ candidate: name, columns, creation,
        actualTaskTableRows: taskTableRows, bytes: Number(size[0].bytes),
        plans: await readPlans(), timestampUpdate50Rows: await writePlan() })
    } finally { await prisma.$executeRawUnsafe(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`) }
  }
}

/** A held old snapshot makes the concurrent build's DML compatibility observable. */
const createIndexWithWriteProbe = async (prisma, { name, columns, taskId }) => {
  let releaseSnapshot, snapshotReady
  const held = new Promise((resolve) => { releaseSnapshot = resolve })
  const ready = new Promise((resolve) => { snapshotReady = resolve })
  const holder = prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${taskId}::uuid`)
    snapshotReady()
    await held
  }, { isolationLevel: 'RepeatableRead', timeout: 30_000 })
  await ready
  const started = performance.now()
  let creationFailure
  const creating = prisma.$executeRawUnsafe(`CREATE INDEX CONCURRENTLY ${name} ON tasks (${columns})`)
    .catch((error) => { creationFailure = error })
  try {
    const deadline = Date.now() + 10_000
    let observed = []
    while (Date.now() < deadline) {
      observed = await prisma.$queryRaw(Prisma.sql`
        SELECT locks.mode, locks.granted, activity.wait_event_type, activity.wait_event
        FROM pg_locks locks JOIN pg_stat_activity activity ON activity.pid = locks.pid
        WHERE locks.relation = 'tasks'::regclass AND activity.pid <> pg_backend_pid()
          AND activity.query LIKE ${`CREATE INDEX CONCURRENTLY ${name}%`}
      `)
      if (observed.some((lock) => lock.mode === 'ShareUpdateExclusiveLock' && lock.granted)) break
      if (creationFailure) throw creationFailure
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    assert.ok(observed.some((lock) => lock.mode === 'ShareUpdateExclusiveLock' && lock.granted),
      'The concurrent build must hold its observed table lock while DML is tested')
    const writeStarted = performance.now()
    await prisma.$executeRaw(Prisma.sql`UPDATE tasks SET detail = detail WHERE id = ${taskId}::uuid`)
    const writeWhileSnapshotHeldMs = performance.now() - writeStarted
    return { mode: 'CONCURRENTLY', observedLocks: observed, writeWhileSnapshotHeldMs,
      elapsedIncludingSnapshotBarrierMs: performance.now() - started,
      proof: 'scoped update completed while the concurrent index held ShareUpdateExclusiveLock' }
  } finally {
    releaseSnapshot()
    await holder
    await creating
    if (creationFailure) throw creationFailure
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = process.argv.indexOf('--evidence')
  await runDatabaseEvaluation({ evidence: flag < 0 ? undefined : process.argv[flag + 1] })
}
