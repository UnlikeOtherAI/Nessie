import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  assertDashboardSourceReadable, assertDashboardSourcesFitAudience, createDashboardMembership,
  createDashboardSource, listDashboardSources, probeSource, setSourceCredential, updateSourceEndpoint,
  type DashboardContext,
} from '@nessie/dashboard'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const columns = [{ key: 'value', label: 'Value', type: 'number', nullable: false }]
const policy = { deniedOrigins: [] }

dbTest('source ownership contains registry, credentials, bindings and material provenance in the selected team', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const colleagueId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: organizationId } })
    await prisma.user.createMany({ data: [userId, colleagueId].map((id) => ({
      id, email: `${id}@source-teams.test`, displayName: id,
    })) })
    await prisma.organizationMember.createMany({ data: [userId, colleagueId].map((id) => ({
      organizationId, userId: id, role: 'admin',
    })) })
    const projects = await Promise.all(['A', 'B'].map(async (name) => {
      const project = await prisma.project.create({ data: { organizationId, name } })
      const team = await prisma.team.create({ data: { projectId: project.id, name } })
      await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
      return { project, team }
    }))
    const a = projects[0]!
    const b = projects[1]!
    const contextFor = (teamId: string | null, actorId = userId): DashboardContext => ({
      prisma, actor: { organizationId, userId: actorId, role: 'admin' },
      membership: createDashboardMembership(prisma, { authority: { teamId } }),
    })
    const context = contextFor(a.team.id)
    const other = contextFor(b.team.id)
    const input = { name: 'Weekly deliveries', origin: 'https://example.com', transform: 'rows', outputColumns: columns }
    const source = await createDashboardSource(context, input, policy)
    assert.equal(source.teamId, a.team.id)
    const otherSource = await createDashboardSource(other, input, policy)
    assert.equal(otherSource.teamId, b.team.id, 'names are independent within teams')
    assert.deepEqual((await listDashboardSources(context)).map((entry) => entry.id), [source.id])
    let credentialCalls = 0
    const credentials = {
      put: async () => { credentialCalls += 1; return 'secret_dashboard_fixture' },
      resolve: async () => { credentialCalls += 1; return 'fixture' },
      delete: async () => { credentialCalls += 1 },
    }
    await assert.rejects(() => probeSource(other, { sourceId: source.id }, policy, credentials))
    await assert.rejects(() => setSourceCredential(other, {
      sourceId: source.id, mode: 'bearer', plaintext: 'fixture',
    }, credentials))
    await assert.rejects(() => updateSourceEndpoint(other, {
      sourceId: source.id, origin: 'https://other.example.com',
    }, policy, credentials))
    assert.equal(credentialCalls, 0, 'cross-team ids never reach credential storage or the network')
    await assert.rejects(() => listDashboardSources(contextFor(null)))
    await assert.rejects(() => createDashboardSource(contextFor(null), input, policy))
    const dashboard = { id: randomUUID(), organizationId, projectId: a.project.id }
    await assert.rejects(() => assertDashboardSourcesFitAudience(context, dashboard, [otherSource.id]))

    const legacy = await prisma.dashboardDataSource.create({ data: {
      organizationId, name: 'Quarantined', authorityUserId: userId, outputColumns: columns,
      createdByType: 'user', createdBy: userId, lastErrorCode: 'SOURCE_TEAM_UNRESOLVED',
    } })
    await assert.rejects(() => assertDashboardSourceReadable(context, legacy.id))
    const materialSource = await prisma.dashboardDataSource.create({ data: {
      organizationId, teamId: a.team.id, name: 'Private evidence', kind: 'static', authorityUserId: userId,
      outputColumns: columns, createdByType: 'user', createdBy: userId,
      material: { create: {
        organizationId, kind: 'json', contentDigest: 'fixture', parser: 'json', provenance: {},
        accessBasis: [{ scopeType: 'organization', scopeId: organizationId }, { scopeType: 'user', scopeId: userId }],
      } },
    } })
    assert.ok((await listDashboardSources(context)).some((entry) => entry.id === materialSource.id))
    assert.equal((await listDashboardSources(contextFor(a.team.id, colleagueId)))
      .some((entry) => entry.id === materialSource.id), false, 'a broad basis never overrides a private restriction')
    await assert.rejects(() => assertDashboardSourcesFitAudience(context, dashboard, [materialSource.id]))
    await prisma.dashboardSourceMaterial.update({ where: { sourceId: materialSource.id }, data: {
      accessBasis: [{ scopeType: 'project', scopeId: a.project.id }],
    } })
    await assertDashboardSourcesFitAudience(context, dashboard, [materialSource.id])
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, colleagueId] } } })
    await prisma.$disconnect()
  }
})
