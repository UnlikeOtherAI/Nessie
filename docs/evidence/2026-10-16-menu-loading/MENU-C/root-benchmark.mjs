import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Prisma, PrismaClient } from '@prisma/client'

// Run from the repository root with node --import tsx. Only a disposable task
// database is accepted; fixtures are random and cleanup is strictly scoped.
assert(process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname.includes('menu_loading'))
const baselineRef = process.argv[2]
assert(baselineRef, 'Pass the exact pre-change Git revision')
const candidateRef = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(execFileSync('git', ['diff', '--name-only', 'HEAD', '--', 'packages/knowledge/src', 'packages/schemas/src'],
  { encoding: 'utf8' }).trim(), '', 'Commit product source before recording its benchmark revision')
const folder = resolve('.nessie')
await mkdir(folder, { recursive: true })
const baselineFile = resolve(folder, 'menu-c-root-baseline.ts')
const source = execFileSync('git', ['show', `${baselineRef}:packages/knowledge/src/native-root.ts`], { encoding: 'utf8' })
await writeFile(baselineFile, source.replaceAll("from './", "from '../packages/knowledge/src/")
  .replace("from '@nessie/db'", "from '../packages/db/dist/index.js'"))
const { buildKnowledgeRoot: before } = await import(pathToFileURL(baselineFile).href)
const { buildKnowledgeRoot: after } = await import(pathToFileURL(resolve('packages/knowledge/src/native-root.ts')).href)
const { createNativeKnowledgeProvider } = await import(pathToFileURL(resolve('packages/knowledge/src/native-provider.ts')).href)
const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
let statements = [], finishMarker
prisma.$on('query', event => {
  if (event.query.includes('AS menu_loading_marker')) finishMarker?.()
  else statements.push(event.query)
})
const drain = async () => {
  const logged = new Promise(resolve => { finishMarker = resolve })
  await prisma.$queryRaw(Prisma.sql`SELECT 1 AS menu_loading_marker`)
  await logged
  finishMarker = undefined
}
const orgId = randomUUID(), userId = randomUUID()
const rows = []
try {
  await prisma.organization.create({ data: { id: orgId, name: 'Menu loading benchmark' } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@menu-loading.test`, displayName: 'Local reader' } })
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId, role: 'owner' } })
  const first = await prisma.project.create({ data: { organizationId: orgId, name: 'Project 00' } })
  const team = await prisma.team.create({ data: { projectId: first.id, name: 'Benchmark' } })
  const projectIds = [first.id, ...Array.from({ length: 31 }, () => randomUUID())]
  await prisma.project.createMany({ data: projectIds.slice(1).map((id, index) => ({
    id, organizationId: orgId, teamId: team.id, name: `Project ${String(index + 1).padStart(2, '0')}`,
  })) })
  const viewer = { team: { teamId: team.id, projectIds: new Set(projectIds), agentIds: new Set() },
    baseEntitled: true, bypass: false, organizationRole: 'owner', uoaMembershipVerified: false,
    userId, projectIds: new Set(projectIds), visibleAgentIds: new Set() }
  const input = { organizationId: orgId, projectId: first.id, userId, accessibleProjectIds: 'all',
    viewer, provider: createNativeKnowledgeProvider(prisma), canManageAccess: () => true }
  const measure = async (label, read) => {
    await drain()
    statements = []
    const start = performance.now()
    const result = await read(prisma, input)
    const ms = performance.now() - start
    await drain()
    assert.equal(result.root.projects.length, 32)
    return { label, ms, queries: statements.length,
      advisoryLocks: statements.filter(query => query.includes('pg_advisory_xact_lock')).length,
      ids: result.root.projects.map(project => project.space.spaceId).sort() }
  }
  const firstUse = await measure('after-missing', after)
  for (let index = 0; index < 5; index += 1) {
    const baseline = await measure('before-existing', before)
    const candidate = await measure('after-existing', after)
    assert.deepEqual(candidate.ids, baseline.ids)
    assert.equal(baseline.advisoryLocks, 33)
    assert.equal(candidate.advisoryLocks, 1)
    rows.push(baseline, candidate)
  }
  // Random fixture ids are unnecessary evidence. Keep counts and timings.
  const withoutIds = ({ ids: _ids, ...row }) => row
  const evidence = { baselineRef, candidateRef, projects: 32, firstUse: withoutIds(firstUse), samples: rows.map(withoutIds),
    boundary: 'Direct native root service; live UOA and legacy agent repair are excluded.' }
  await writeFile(resolve('docs/evidence/2026-10-16-menu-loading/MENU-C/root-benchmark.json'),
    `${JSON.stringify(evidence, null, 2)}\n`)
  console.log(JSON.stringify(evidence))
} finally {
  await prisma.organization.deleteMany({ where: { id: orgId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
}
