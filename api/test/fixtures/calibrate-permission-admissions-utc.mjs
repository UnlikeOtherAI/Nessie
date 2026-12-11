import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

const database = 'nessie_admission_calibration'
const writerRole = 'admission_writer'
const observerRole = 'admission_observer'
const [start, before, inside, end] = [
  '2025-05-01T11:00:00.000Z',
  '2025-05-01T10:59:59.999Z',
  '2025-05-01T11:00:59.999Z',
  '2025-05-01T11:01:00.000Z',
]

function fixtureUrl(value) {
  let address
  try {
    address = new URL(value)
  } catch {
    throw new Error('Provide both disposable PostgreSQL fixture URLs')
  }
  assert.ok(['postgres:', 'postgresql:'].includes(address.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname) &&
    address.pathname === '/' + database && !address.search,
  'Use the dedicated loopback calibration database')
  return address
}

const writerUrl = fixtureUrl(process.env.DATABASE_URL)
const observerUrl = fixtureUrl(process.env.ADMISSION_OBSERVER_DATABASE_URL)
assert.ok(writerUrl.host === observerUrl.host &&
  writerUrl.username === writerRole && observerUrl.username === observerRole,
'Use separate writer and observer roles on the same database')

const writer = new PrismaClient({ datasourceUrl: writerUrl.href })
const observer = new PrismaClient({ datasourceUrl: observerUrl.href })
try {
  const [reader] = await observer.$queryRaw`
    SELECT current_user AS role, current_setting('TimeZone') AS zone,
      current_setting('transaction_read_only') = 'on' AS readonly,
      has_table_privilege(current_user, 'runs', 'INSERT, UPDATE, DELETE, TRUNCATE') AS "canWrite"
  `
  assert.deepEqual(reader, { role: observerRole, zone: 'America/Los_Angeles', readonly: true, canWrite: false })
  const [author] = await writer.$queryRaw`SELECT current_user AS role`
  assert.equal(author.role, writerRole)

  const { scope, expected } = await writer.$transaction(async tx => {
    const organization = await tx.organization.create({ data: { name: 'Synthetic admission UTC calibration' } })
    const project = await tx.project.create({ data: { organizationId: organization.id, name: 'Calibration' } })
    const team = await tx.team.create({ data: { projectId: project.id, name: 'Calibration' } })
    await tx.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const channel = await tx.channel.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: team.id, label: 'Calibration', slug: 'calibration',
    } })
    const agent = await tx.agent.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: team.id, name: 'Calibration',
    } })
    const thread = await tx.thread.create({ data: { channelId: channel.id } })
    const expected = []
    for (const timestamp of [before, start, inside, end]) {
      const run = await tx.run.create({ data: { agentId: agent.id, threadId: thread.id, createdAt: new Date(timestamp) } })
      if (timestamp === start || timestamp === inside) expected.push([run.id, timestamp, null])
    }
    const sourceRevision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    return { scope: { database, sourceRevision, organizationId: organization.id, teamId: team.id,
      channelIds: [channel.id], start, end }, expected }
  })

  mkdirSync('.artifacts', { recursive: true })
  const outputDir = mkdtempSync(resolve('.artifacts/nessie-admission-utc-'))
  const scopePath = join(outputDir, 'scope.json')
  const outputPath = join(outputDir, 'admissions.json')
  writeFileSync(scopePath, JSON.stringify(scope), { flag: 'wx', mode: 0o600 })
  execFileSync(process.execPath, ['api/test/fixtures/capture-permission-admissions.mjs', scopePath, outputPath], {
    env: { ...process.env, DATABASE_URL: observerUrl.href }, stdio: 'inherit',
  })
  const packet = JSON.parse(readFileSync(outputPath, 'utf8'))
  assert.equal(packet.sourceRevision, scope.sourceRevision)
  assert.deepEqual(packet.records.map(run => [run.runId, run.createdAt, run.admissionVerified]), expected)
  console.log('UTC boundary calibration passed. Synthetic packet: ' + outputPath)
} finally {
  await Promise.all([writer.$disconnect(), observer.$disconnect()])
}
