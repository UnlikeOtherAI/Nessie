import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { createLatestIndexFixture } from './latest-index-fixture.js'

const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const failureFact = error => ({ name: error instanceof Error ? error.name : 'NonErrorThrow',
  code: typeof error?.code === 'string' ? error.code : null })

/** Faults occur after real PostgreSQL commits, using the actual fixture owner. */
export const evaluateLatestFixtureFaults = async ({ evidence }) => {
  assert.ok(!process.env.CI, 'The isolated fixture recovery investigation is local only')
  assert.equal(new URL(process.env.DATABASE_URL).pathname.slice(1), 'nessie_interface_perf_20261016_04')
  assert.ok(evidence && isAbsolute(evidence) && relative(repoRoot, evidence).startsWith('..')
    && !evidence.replaceAll('\\', '/').includes('/.worktrees/'), 'Use durable evidence outside worktrees')
  const prisma = new PrismaClient()
  const report = { proof: 'real-postgres-latest-fixture-interrupted-writes', n: 1, host: hostname(),
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8',
      windowsHide: true }).trim(), cases: [], failure: null, cleanupFailures: [],
    limitations: ['Faults wrap real committed writes; no copied teardown or fake database.',
      'Recovery/count evidence only, not a latency comparison.'] }
  let primaryError
  try {
    for (const mode of ['organization-response-lost', 'team-link-interrupted']) {
      const interrupted = new Error(`PERF04 ${mode}`)
      let armed = true
      const client = prisma.$extends({ query: { async $allOperations({ model, operation, args, query }) {
        const result = await query(args)
        const boundary = mode === 'organization-response-lost'
          ? model === 'Organization' && operation === 'create'
          : model === 'Project' && operation === 'updateMany' && args.data.teamId
        if (armed && boundary) {
          armed = false
          throw interrupted
        }
        return result
      } } })
      const fixture = createLatestIndexFixture(client)
      let caseFailure
      try {
        await assert.rejects(() => fixture.seed(), error => error === interrupted)
        const ids = fixture.remainingOrganizationIds
        assert.equal(ids.length, 1, 'ownership must survive a committed write with a lost response')
        const organizations = await prisma.organization.count({ where: { id: { in: ids } } })
        assert.equal(organizations, 1, 'the fault must occur after the actual organization commit')
        const linkedProjects = await prisma.project.count({ where: { organizationId: { in: ids },
          teamId: { not: null } } })
        assert.equal(linkedProjects, mode === 'team-link-interrupted' ? 20 : 0)
        await fixture.cleanup()
        const remainingOrganizations = await prisma.organization.count({ where: { id: { in: ids } } })
        const remainingProjects = await prisma.project.count({ where: { organizationId: { in: ids } } })
        assert.equal(remainingOrganizations, 0)
        assert.equal(remainingProjects, 0)
        assert.deepEqual(fixture.remainingOrganizationIds, [])
        report.cases.push({ mode, organizationIds: ids, committedOrganizations: organizations,
          committedLinkedProjects: linkedProjects, remainingOrganizations, remainingProjects })
      } catch (error) {
        caseFailure = error
        throw error
      } finally {
        try { await fixture.cleanup() }
        catch (error) {
          report.cleanupFailures.push({ phase: mode, organizationIds: fixture.remainingOrganizationIds,
            ...failureFact(error) })
          if (!caseFailure) throw error
        }
      }
    }
  } catch (error) {
    primaryError = error
    report.failure = failureFact(error)
  } finally {
    try { await prisma.$disconnect() }
    catch (error) { report.cleanupFailures.push({ phase: 'disconnect', ...failureFact(error) }) }
    try {
      await mkdir(evidence, { recursive: true })
      await writeFile(resolve(evidence, 'latest-fixture-faults.json'), `${JSON.stringify(report, null, 2)}\n`)
    } catch (error) {
      report.cleanupFailures.push({ phase: 'persist', ...failureFact(error) })
      console.error(JSON.stringify(report))
    }
  }
  if (report.failure) throw primaryError
  assert.deepEqual(report.cleanupFailures, [])
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
  try {
    const report = await evaluateLatestFixtureFaults(values)
    console.log(JSON.stringify(report))
  } catch (error) {
    console.error(`PERF04 Latest fixture fault investigation failed: ${JSON.stringify(failureFact(error))}`)
    process.exitCode = 1
  }
}
