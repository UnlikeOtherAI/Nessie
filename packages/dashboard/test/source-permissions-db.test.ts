import { assertDashboardAccess } from '../src/access.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createDashboardMembership } from '../src/services/dashboard-membership.js'
import { createDashboardSource, listDashboardSources, probeSource, setSourceCredential } from '../src/services/dashboard-sources.js'
import { assertDashboardSourceReadable, assertDashboardSourcesReadableForViewer,
  setDashboardSourceGrant } from '../src/services/dashboard-source-access.js'
import type { DashboardContext } from '../src/services/dashboards.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a shared result grants no source use or management; an explicit source grant does', async (t) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Source access test' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Shared results' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const users = await Promise.all(['author', 'viewer'].map(name => prisma.user.create({ data: {
    email: randomUUID() + '@example.test', displayName: name,
  } })))
  t.after(async () => {
    await prisma.dashboardDataSource.updateMany({ where: { organizationId: org.id }, data: { currentAuthorityEpochId: null } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  })
  for (const user of users) {
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  }
  const context = (index: number): DashboardContext => ({ prisma,
    actor: { userId: users[index]!.id, organizationId: org.id, role: 'member' },
    membership: createDashboardMembership(prisma, { authority: { teamId: team.id } }),
  })
  const owner = context(0), viewer = context(1), policy = { deniedOrigins: [] }
  const input = { name: 'Private source', origin: 'https://metrics.example.test', transform: 'items',
    outputColumns: [{ key: 'value', label: 'Value', type: 'number' }] }
  const source = await createDashboardSource(owner, input, policy)
  const dashboard = await prisma.dashboard.create({ data: { organizationId: org.id, projectId: project.id,
    title: 'Shared report', createdBy: users[0]!.id, createdByType: 'user' } })
  await assertDashboardAccess({ ...viewer, resource: { type: 'dashboard', id: dashboard.id }, capability: 'view' })
  let secretCalls = 0
  const credentials = { put: async () => { secretCalls++; return 'secret' },
    resolve: async () => { secretCalls++; return 'secret' }, delete: async () => {} }
  assert.equal((await listDashboardSources(viewer)).length, 0)
  await assert.rejects(assertDashboardSourceReadable(viewer, source.id))
  await assert.rejects(probeSource(viewer, { sourceId: source.id }, policy, credentials))
  await assert.rejects(createDashboardSource(viewer, { ...input, sourceId: source.id }, policy))
  await assert.rejects(setSourceCredential(viewer, { sourceId: source.id, mode: 'bearer', plaintext: 'key' }, credentials))
  assert.equal(secretCalls, 0)
  // Saved results use live original source authority; they do not require a viewer source grant.
  await assertDashboardSourcesReadableForViewer(viewer,
    dashboard, [source.id])
  await setDashboardSourceGrant(owner, { sourceId: source.id, userId: users[1]!.id, level: 'view' })
  await assertDashboardSourceReadable(viewer, source.id)
  await assert.rejects(setSourceCredential(viewer, { sourceId: source.id, mode: 'bearer', plaintext: 'key' }, credentials))
  await setDashboardSourceGrant(owner, { sourceId: source.id, userId: users[1]!.id, level: 'edit' })
  await setSourceCredential(viewer, { sourceId: source.id, mode: 'bearer', plaintext: 'key' }, credentials)
  assert.equal(secretCalls, 1)
  await setDashboardSourceGrant(owner, { sourceId: source.id, userId: users[1]!.id, level: null })
  await assert.rejects(assertDashboardSourceReadable(viewer, source.id))
  await assert.rejects(assertDashboardSourcesReadableForViewer(viewer,
    dashboard, [source.id]))
})
