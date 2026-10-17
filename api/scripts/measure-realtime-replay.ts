import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { freemem, hostname, platform, totalmem } from 'node:os'
import { isAbsolute, resolve } from 'node:path'
import { mock } from 'node:test'
import { parseArgs } from 'node:util'
import { Pool } from 'pg'
import { listRealtimeEventsAfterCursor, type RealtimeReplayEvent } from '@nessie/runtime'
import { formatUserSseEvent } from '../src/realtime/notification-delivery.js'

const { values } = parseArgs({ options: {
  evidence: { type: 'string' }, samples: { type: 'string', default: '30' },
  rows: { type: 'string', default: '20000' }, mode: { type: 'string', default: 'paired' },
} })
assert.ok(values.evidence && isAbsolute(values.evidence), 'Use an absolute durable evidence directory')
const directory = resolve(values.evidence)
assert.ok(!directory.replaceAll('\\', '/').includes('/.worktrees/'))
assert.ok(process.env.DATABASE_URL, 'Privately export the dedicated PERF-07 database')
const database = new URL(process.env.DATABASE_URL)
assert.equal(database.pathname.slice(1), 'nessie_interface_perf_20261016_07')
assert.ok(values.mode === 'paired' || values.mode === 'structural')
const paired = values.mode === 'paired'
const samples = paired ? Number(values.samples) : 1
const warmups = paired ? 5 : 0
const rows = Number(values.rows)
assert.ok(!paired || Number.isInteger(samples) && samples >= 30)
assert.ok(Number.isInteger(rows) && rows >= 20_000 && rows <= 200_000)
await mkdir(directory, { recursive: true })
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 })
const query = mock.method(pool, 'query') // Records the actual real query; no replacement implementation.
const organizations: string[] = []
const plans = new Map<string, { text: string; params: unknown[] }>()
type Input = Parameters<typeof listRealtimeEventsAfterCursor>[1]
type Row = { id: string; channel_id: string | null; recipient_user_id: string | null;
  event_type: string; payload: unknown; created_at: Date }
type FixtureRow = { id: bigint; first: boolean; original: boolean }
type Fixture = { input: Input; records: FixtureRow[]; dimensions: Record<string, unknown> }

// Exact selection statement from 95fa realtime.ts. Mapping only adapts its old
// row shape to the existing measurement formatter; authority is not simulated.
const frozenRead = async (input: Input) => {
  const result = await pool.query<Row>(`
      SELECT id, organization_id, channel_id, recipient_user_id, event_type, payload, created_at
      FROM realtime_events
      WHERE organization_id = $1
        AND id > $2
        AND (
          channel_id = ANY($3::uuid[])
          OR recipient_user_id = $4
        )
      ORDER BY id ASC
      LIMIT $5
    `, [input.organizationId, input.afterEventId, input.channelIds, input.userId, 5_001])
  const events: RealtimeReplayEvent[] = result.rows.slice(0, 5_000).map((row) => ({
    id: BigInt(row.id), channelId: row.channel_id, recipientUserId: row.recipient_user_id,
    eventType: row.event_type, payload: row.payload, createdAt: row.created_at,
  }))
  return { events, truncated: result.rows.length > 5_000 }
}

const newOrganization = async () => {
  const id = randomUUID()
  organizations.push(id)
  await pool.query(`INSERT INTO organizations (id, name, created_at, updated_at)
    VALUES ($1, 'PERF07 replay cost fixture', now(), now())`, [id])
  return id
}

const seed = async (mode: 'first' | 'secondary' | 'small-target'): Promise<Fixture> => {
  const organizationId = await newOrganization()
  const target = `f${randomUUID().slice(1)}`
  const ambient = `1${randomUUID().slice(1)}`
  const userId = randomUUID()
  const size = mode === 'small-target' ? 40 : rows
  const step = mode === 'small-target' ? 4 : 200
  const result = await pool.query<{ id: string; channel_id: string; delivery_routing: {
    version: number; scopes: { kind: string; channelId: string }[] } }>(`
    INSERT INTO realtime_events (organization_id, channel_id, event_type, payload, delivery_routing, created_at)
    SELECT $1, CASE WHEN $5::boolean AND n % $4 = 0 THEN $2::uuid ELSE $3::uuid END,
      'message.new', jsonb_build_object('type', 'event', 'event', 'message.new', 'ts', now(),
        'data', jsonb_build_object('fixture', repeat('synthetic-replay-body ', 20))),
      jsonb_build_object('version', 1, 'scopes', CASE
        WHEN n % $4 <> 0 THEN jsonb_build_array(jsonb_build_object('kind', 'channel', 'channelId', $3::text))
        WHEN $5::boolean THEN jsonb_build_array(jsonb_build_object('kind', 'channel', 'channelId', $2::text))
        ELSE jsonb_build_array(jsonb_build_object('kind', 'channel', 'channelId', $3::text),
          jsonb_build_object('kind', 'channel', 'channelId', $2::text)) END), now()
    FROM generate_series(1, $6::integer) n
    RETURNING id::text, channel_id, delivery_routing`,
  [organizationId, target, ambient, step, mode !== 'secondary', size])
  const records = result.rows.map((row) => ({ id: BigInt(row.id), first: row.channel_id === target,
    original: row.delivery_routing.scopes.some((scope) => scope.channelId === target) }))
  // Oracle uses the actually inserted original facts, not the candidate WHERE.
  // Ordering is independently explicit; no INSERT/RETURNING ordering assumed.
  records.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  return { input: { organizationId, userId, channelIds: [target], afterEventId: 0n }, records,
    dimensions: { mode, organizationRows: size, matchingFirst: records.filter((row) => row.first).length,
      matchingOriginal: records.filter((row) => row.original).length,
      scopeWidth: mode === 'secondary' ? [1, 2] : [1] } }
}

const seedUnrelated = async () => {
  for (let index = 0; index < 10; index += 1) {
    const organizationId = await newOrganization()
    await pool.query(`INSERT INTO realtime_events
      (organization_id, channel_id, event_type, payload, delivery_routing, created_at)
      SELECT $1::uuid, $2::uuid, 'alert.read',
        '{"type":"event","event":"alert.read","data":{},"ts":"2026-10-16T00:00:00Z"}',
        jsonb_build_object('version', 1, 'scopes', jsonb_build_array(
          jsonb_build_object('kind', 'channel', 'channelId', $2::text))), now()
      FROM generate_series(1, $3::integer)`, [organizationId, randomUUID(), Math.ceil(rows / 10)])
  }
}

const oracle = (fixture: Fixture, variant: 'frozen' | 'candidate', input: Input) => {
  const cursorValid = input.afterEventId === 0n || fixture.records.some((row) => row.id === input.afterEventId
    && row.original)
  const after = variant === 'candidate' && !cursorValid ? 0n : input.afterEventId
  return fixture.records.filter((row) => row.id > after
    && (variant === 'frozen' ? row.first : row.original)).map((row) => row.id).slice(0, 5_000)
}
const distribution = (numbers: number[]) => {
  const sorted = [...numbers].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return { n: sorted.length, median: sorted.length % 2 ? sorted[middle]
    : (sorted[middle - 1]! + sorted[middle]!) / 2, p95: sorted[Math.ceil(sorted.length * 0.95) - 1] }
}
const report = {
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(),
  tree: execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8', windowsHide: true }).trim(),
  referenceRevision: '95fa0a3860ed4042a13acb3bb8db8541eb920fee',
  method: 'Actual PostgreSQL replay selection, exact frozen selector vs current single-MVCC reader; '
    + 'no HTTP/delivery authority',
  mode: values.mode, timingAccepted: false,
  timingBoundary: paired ? 'Attach a separate qualified quiet-window admission before accepting latency.'
    : 'One read per variant plus actual plans under recorded load; elapsed values are descriptive only.',
  host: { hostname: hostname(), platform: platform(), freeMemory: freemem(), totalMemory: totalmem(),
    load: 'Attach the reserved-window host/Fedora CPU/process probe separately.' },
  databaseTransport: database.port === '52294' ? 'Scoped reverse forward to existing PostgreSQL' : 'Direct',
  warmups, samplesPerVariant: samples, rowsPerLargeFixture: rows,
  preexistingRows: 0,
  fixturePopulation: null as unknown,
  cells: [] as unknown[], plans: [] as unknown[],
}
try {
  report.preexistingRows = Number((await pool.query('SELECT count(*) AS rows FROM realtime_events')).rows[0].rows)
  const fixtures = [await seed('first'), await seed('secondary')]
  await seedUnrelated()
  fixtures.push(await seed('small-target'))
  fixtures.push({ input: { organizationId: await newOrganization(), userId: randomUUID(),
    channelIds: [randomUUID()], afterEventId: 0n }, records: [], dimensions: { mode: 'empty-log', organizationRows: 0,
    matchingFirst: 0, matchingOriginal: 0, scopeWidth: [] } })
  report.fixturePopulation = { organizations: organizations.length,
    ...(await pool.query(
      'SELECT count(*)::integer AS rows FROM realtime_events WHERE organization_id = ANY($1::uuid[])',
      [organizations])).rows[0] }
  await pool.query('ANALYZE realtime_events')
  for (const fixture of fixtures) {
    const visible = fixture.records.filter((row) => row.original)
    const positions: Record<string, bigint> = visible.length
      ? { cold: 0n, resumed: visible[0]!.id, empty: visible.at(-1)!.id }
      : { cold: 0n, refusedResume: 1n }
    for (const [position, afterEventId] of Object.entries(positions)) {
      const input = { ...fixture.input, afterEventId }
      const variants = { frozen: () => frozenRead(input), candidate: () => listRealtimeEventsAfterCursor(pool, input) }
      for (let index = 0; index < warmups; index += 1) for (const read of Object.values(variants)) await read()
      const runs: { variant: string; sample: number; elapsedMs: number; queries: number;
        materializedRows: number; payloadBytes: number; candidateSseBytesBeforeAuthority: number }[] = []
      for (let sample = 0; sample < samples; sample += 1) {
        for (const variant of sample % 2 ? ['candidate', 'frozen'] as const : ['frozen', 'candidate'] as const) {
          query.mock.resetCalls()
          const started = performance.now()
          const result = await variants[variant]()
          const elapsedMs = performance.now() - started
          assert.deepEqual(result.events.map((event) => event.id), oracle(fixture, variant, input))
          assert.equal(result.truncated, false, 'these sparse cells are below the cap')
          if (variant === 'candidate') {
            const valid = input.afterEventId === 0n || fixture.records.some((row) => row.id === input.afterEventId
              && row.original)
            assert.equal('cursorReset' in result ? result.cursorReset : undefined,
              valid ? undefined : 'replay_cursor_unavailable')
          }
          const calls = query.mock.calls
          assert.equal(calls.length, 1, 'one actual SQL statement, including candidate cursor validation')
          const text: unknown = calls[0]!.arguments[0]
          const params: unknown = calls[0]!.arguments[1]
          assert.equal(typeof text, 'string')
          assert.ok(Array.isArray(params))
          plans.set(`${String(fixture.dimensions.mode)}/${position}/${variant}`, { text: text as string, params })
          runs.push({ variant, sample, elapsedMs, queries: calls.length, materializedRows: result.events.length,
            payloadBytes: result.events.reduce((sum, event) =>
              sum + Buffer.byteLength(JSON.stringify(event.payload)), 0),
            candidateSseBytesBeforeAuthority: result.events.reduce((sum, event) =>
              sum + Buffer.byteLength(formatUserSseEvent(event)), 0) })
        }
      }
      report.cells.push({ fixture: fixture.dimensions, position,
        selectedRowsEquivalent: oracle(fixture, 'frozen', input).join(',')
          === oracle(fixture, 'candidate', input).join(','),
        disposition: fixture.dimensions.mode === 'secondary'
          ? 'Candidate restores legitimate secondary original-audience replay; old empty result is not equivalent work.'
          : 'Same selected rows; timing includes mandatory cursor/retention/full-routing validation.',
        summary: Object.fromEntries(['frozen', 'candidate'].map((variant) => [variant,
          distribution(runs.filter((run) => run.variant === variant).map((run) => run.elapsedMs))])), runs })
    }
  }
  for (const [cell, statement] of plans) {
    const result = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${statement.text}`, statement.params)
    report.plans.push({ cell, plan: result.rows })
  }
  await writeFile(resolve(directory, 'replay-selection.json'), `${JSON.stringify(report, null, 2)}\n`)
  console.log(`Saved ${report.cells.length} replay-selection cells; no URL, parameters or credentials persisted.`)
} finally {
  query.mock.restore()
  try { await pool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [organizations]) }
  finally { await pool.end() }
}
