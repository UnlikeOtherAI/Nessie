import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname, loadavg, freemem } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import pg from 'pg'
import { listContacts } from '../../../../../api/src/services/comms/contacts/list.ts'
import { REPO_ROOT } from '../../../navigation/lib/config.mjs'
import { createDatabaseMeasurement } from '../../harness/database-measurement.mjs'
import { cleanupContactDepthFixture } from './contact-depth-fixture.js'

// Explicit opt-in service/SQL driver, not a browser scenario or a benchmark of CRM providers.
const { values } = parseArgs({ options: { evidence: { type: 'string' }, revision: { type: 'string' },
  samples: { type: 'string', default: '30' }, warmups: { type: 'string', default: '5' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), '--evidence needs an absolute durable directory')
assert.ok(relative(REPO_ROOT, values.evidence).startsWith('..'), 'Evidence must live outside this worktree')
assert.ok(!values.evidence.replaceAll('\\', '/').includes('/.worktrees/'), 'Evidence cannot live in another worktree')
assert.ok(process.env.DATABASE_URL, 'Export the allocated migrated DATABASE_URL privately')
assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_09',
  'This evaluator only writes its allocated fixture database')
const samples = Number(values.samples), warmups = Number(values.warmups)
assert.ok(Number.isInteger(samples) && samples > 0 && Number.isInteger(warmups) && warmups >= 0)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const measurementUrl = new URL(process.env.DATABASE_URL)
measurementUrl.searchParams.set('connection_limit', '4')
const prisma = new PrismaClient({ datasources: { db: { url: measurementUrl.href } }, log: [{ emit: 'event', level: 'query' }] })
const writer = new PrismaClient({ datasources: { db: { url: measurementUrl.href } } })
const planner = new pg.Client({ connectionString: process.env.DATABASE_URL })
const meter = createDatabaseMeasurement(prisma)
const uid = number => `e9000000-0000-4000-8000-${String(number).padStart(12, '0')}`
const ids = { org: uid(1), project: uid(2), team: uid(3), user: uid(4), inserted: uid(90_000) }
const time = new Date('2026-10-16T09:00:00.000Z')
const actor = { actor: { actorType: 'user', actorId: ids.user, roles: ['member'] },
  tenant: { organizationId: ids.org, projectId: ids.project, teamId: ids.team },
  actionContext: { requestId: 'perf-09-contact-depth' } }
const scope = { organizationId: ids.org, actorUserId: ids.user, teamIds: [ids.team], endpoints: [] }
const deps = { prisma, records: { read: async () => { throw new Error('Unlinked fixture must not read a CRM') } },
  secretResolver: { resolve: async () => null }, deepCrm: { mcpUrl: 'https://example.invalid', identity: null },
  embeddingModel: null, shouldEvaluate: () => false }
const encode = offset => Buffer.from(JSON.stringify({ offset })).toString('base64url')
const read = (sort, offset = 0, cursor = encode(offset)) => listContacts(deps, actor, scope,
  { sort, view: 'people', limit: 25, cursor, teamId: ids.team })
const report = { schemaVersion: 1, createdAt: new Date().toISOString(), productRevision: values.revision ?? revision,
  evaluatorRevision: revision, host: { hostname: hostname(), loadavg: loadavg(), freeMemoryBytes: freemem() },
  proof: 'real-postgres-contact-service-read-with-explicit-scope', protocol: { samples, warmups, limit: 25,
    alternation: 'shallow/deep order reverses each sample within each scale and sort' }, success: false,
  fixture: { ids, view: 'people', crmAuthorities: 0, rows: [], identitiesPerContact: 2,
    equalSortKeyGroup: 3, timestamp: time.toISOString() },
  samples: [], plans: [], mutations: [], limitations: [
    'Calls the real Contacts service with a supplied local-install actor and explicit scope; no signed HTTP or live UOA proof.',
    'No CRM links, streams, suggestions or provider tokens are seeded; provider pagination is outside this experiment.',
    'The aggregate selector, count and existing fixed-page hydration work are measured together; SQL plans isolate selection.',
    'A separate database client writes between pages of a reader walk; this is concurrent inventory mutation, not lock contention.',
    'These are local service timings with no browser, transport or production-load claim. Migration is a separate conditional decision.',
  ] }
if (samples < 30 || warmups < 5) report.limitations.push('Smoke only: below the common latency sample protocol.')
let captured = null, capture = false
prisma.$on('query', event => {
  if (capture && !captured && event.query.includes('FROM comms_contacts c') && event.query.includes('OFFSET')) {
    captured = { sql: event.query, params: JSON.parse(event.params) }
  }
})

const contact = index => ({ id: uid(100_000 + index), organizationId: ids.org, teamId: ids.team })
const identities = index => [0, 1].map(variant => ({ id: uid(200_000 + 2 * index + variant),
  organizationId: ids.org, teamId: ids.team, contactId: contact(index).id, provider: 'email',
  senderKey: `fixture-${index}-${variant}@pagination.invalid`,
  senderLabel: `Contact ${String(Math.floor(index / 3)).padStart(5, '0')}`,
  firstSeenAt: time, lastSeenAt: new Date(time.getTime() - Math.floor(index / 3) * 1000 - variant * 100) }))
const deleteContacts = async client => {
  await client.commsContactIdentity.deleteMany({ where: { organizationId: ids.org } })
  await client.commsContact.deleteMany({ where: { organizationId: ids.org } })
}
const restore = async index => {
  await writer.commsContact.create({ data: contact(index) })
  await writer.commsContactIdentity.createMany({ data: identities(index) })
}
try {
  await planner.connect()
  await prisma.organization.upsert({ where: { id: ids.org }, update: {},
    create: { id: ids.org, name: 'Contact pagination fixture' } })
  await prisma.project.upsert({ where: { id: ids.project }, update: {},
    create: { id: ids.project, organizationId: ids.org, name: 'Contact fixture project' } })
  await prisma.team.upsert({ where: { id: ids.team }, update: {},
    create: { id: ids.team, projectId: ids.project, name: 'Contact fixture team' } })
  await prisma.project.update({ where: { id: ids.project }, data: { teamId: ids.team } })
  assert.equal(await prisma.commsCrmAuthority.count({ where: { organizationId: ids.org, teamId: ids.team } }), 0,
    'The current People service must use its no-CRM local contact fallback')
  // No human account/profile is created: the service accepts this explicit subject/scope.
  for (const count of [1000, 10_000]) {
    await deleteContacts(prisma)
    for (let start = 0; start < count; start += 500) {
      const indices = Array.from({ length: Math.min(500, count - start) }, (_, offset) => start + offset)
      await prisma.commsContact.createMany({ data: indices.map(contact) })
      await prisma.commsContactIdentity.createMany({ data: indices.flatMap(identities) })
    }
    await prisma.$executeRawUnsafe('ANALYZE comms_contacts')
    await prisma.$executeRawUnsafe('ANALYZE comms_contact_identities')
    report.fixture.rows.push({ contacts: count, identities: count * 2 })
    for (const sort of ['lastSeen', 'name']) {
      const depth = count - 25
      for (let sample = 0; sample < warmups; sample++) { await read(sort); await read(sort, depth) }
      for (let sample = 0; sample < samples; sample++) {
        for (const offset of sample % 2 ? [depth, 0] : [0, depth]) {
          capture = sample === 0
          captured = null
          const measured = await meter.measure(() => read(sort, offset))
          capture = false
          assert.equal(measured.value.rows.length, 25)
          assert.equal(measured.value.meta.total, count)
          assert.deepEqual(measured.value.rows.map(row => row.id),
            Array.from({ length: 25 }, (_, index) => contact(offset + index).id), 'ties use the stable contact id')
          report.samples.push({ contacts: count, sort, offset, sample, measurement: measured.measurement,
            responseBytes: Buffer.byteLength(JSON.stringify(measured.value)) })
          if (captured) {
            const plan = await planner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${captured.sql}`, captured.params)
            report.plans.push({ contacts: count, sort, offset, sql: captured.sql, params: captured.params,
              plan: plan.rows })
          }
        }
      }
    }
  }
  for (const sort of ['lastSeen', 'name']) {
    const first = await read(sort)
    await writer.commsContact.create({ data: { id: ids.inserted, organizationId: ids.org, teamId: ids.team } })
    await writer.commsContactIdentity.create({ data: { id: uid(90_001), organizationId: ids.org, teamId: ids.team,
      contactId: ids.inserted, provider: 'email', senderKey: 'inserted@pagination.invalid', senderLabel: '000 inserted',
      firstSeenAt: time, lastSeenAt: new Date(time.getTime() + 1000) } })
    const afterInsert = await read(sort, 0, first.meta.nextCursor)
    const duplicateIds = afterInsert.rows.filter(row => first.rows.some(previous => previous.id === row.id))
      .map(row => row.id)
    await writer.commsContactIdentity.deleteMany({ where: { contactId: ids.inserted } })
    await writer.commsContact.delete({ where: { id: ids.inserted } })
    const expectedNext = await read(sort, 25)
    await writer.commsContactIdentity.deleteMany({ where: { contactId: first.rows[0].id } })
    await writer.commsContact.delete({ where: { id: first.rows[0].id } })
    const afterDelete = await read(sort, 0, first.meta.nextCursor)
    const skippedIds = expectedNext.rows.filter(row => !afterDelete.rows.some(next => next.id === row.id))
      .map(row => row.id)
    report.mutations.push({ sort, writer: 'separate Prisma client, completed between reader pages',
      firstIds: first.rows.map(row => row.id), afterInsertIds: afterInsert.rows.map(row => row.id), duplicateIds,
      expectedNextIds: expectedNext.rows.map(row => row.id), afterDeleteIds: afterDelete.rows.map(row => row.id),
      skippedIds })
    await restore(0)
  }
  report.success = true
} catch (error) {
  report.failure = { name: error.name, message: error.message }
  throw error
} finally {
  await mkdir(values.evidence, { recursive: true })
  // Freeze raw proof first, then record cleanup separately even if it refuses.
  await writeFile(resolve(values.evidence, 'contact-depth.json'), `${JSON.stringify(report, null, 2)}\n`)
  let cleanupError
  report.measurementSuccess = report.success
  try {
    report.cleanup = await cleanupContactDepthFixture(prisma, {
      organizationId: ids.org, projectId: ids.project, teamId: ids.team,
    })
  } catch (error) {
    cleanupError = error
    report.success = false
    report.cleanup = { success: false, message: error.message }
  } finally {
    await writeFile(resolve(values.evidence, 'contact-depth.json'), `${JSON.stringify(report, null, 2)}\n`)
    await Promise.allSettled([prisma.$disconnect(), writer.$disconnect(), planner.end()])
  }
  if (cleanupError) throw cleanupError
}
console.log('PERF-09 Contacts: bounded service samples, SQL plans and cross-page mutation evidence saved')
