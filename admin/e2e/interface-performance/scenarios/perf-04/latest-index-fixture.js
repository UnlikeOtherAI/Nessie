import { randomUUID } from 'node:crypto'

/** Isolated index fixture: selected-team rows plus independently owned background. */
export const createLatestIndexFixture = (prisma) => {
  const organizationIds = new Set()
  const stamp = new Date('2026-10-16T09:00:00Z')
  const seedOrganization = async (name, count, projectCount) => {
    // Retain ownership if the insert commits but its response is lost.
    const organizationId = randomUUID()
    organizationIds.add(organizationId)
    const organization = await prisma.organization.create({ data: { id: organizationId, name } })
    const projects = []
    const spaces = []
    for (let index = 0; index < projectCount; index += 1) {
      projects.push(await prisma.project.create({ data: { organizationId: organization.id,
        name: `${name} project ${index}` } }))
    }
    const team = await prisma.team.create({ data: { projectId: projects[0].id, name: `${name} team` } })
    await prisma.project.updateMany({ where: { id: { in: projects.map(project => project.id) } },
      data: { teamId: team.id } })
    for (const project of projects) spaces.push(await prisma.knowledgeSpace.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: team.id,
      name: `${name} ${project.name}`, createdBy: 'fixture-owner', visibility: 'project',
    } }))
    const ids = []
    for (let offset = 0; offset < count; offset += 500) {
      const rows = Array.from({ length: Math.min(500, count - offset) }, (_, local) => {
        const index = offset + local
        const scope = index % projects.length
        return { id: randomUUID(), organizationId: organization.id, projectId: projects[scope].id,
          teamId: team.id, spaceId: spaces[scope].id, createdBy: 'fixture-owner',
          title: `Synthetic page ${String(index).padStart(6, '0')}`, position: index,
          kind: index % 17 === 0 ? 'folder' : 'document', status: index % 13 === 0 ? 'archived' : 'draft',
          deletedAt: index % 19 === 0 ? stamp : null,
          createdAt: stamp, updatedAt: new Date(stamp.getTime() + index * 1000),
        }
      })
      await prisma.knowledgePage.createMany({ data: rows })
      await prisma.knowledgePageVersion.createMany({ data: rows.filter(row => row.kind !== 'folder')
        .map(row => ({ pageId: row.id, versionNumber: 1, authorType: 'user', authorId: 'fixture-owner',
          body: '<p>Synthetic current version for metadata query planning.</p>' })) })
      ids.push(...rows.map(row => row.id))
    }
    return { organization, projects, spaces, team, ids }
  }
  const seed = async () => {
    const target = await seedOrganization(`PERF04 target ${randomUUID()}`, 10_000, 20)
    for (let index = 0; index < 4; index += 1) {
      await seedOrganization(`PERF04 independent ${index} ${randomUUID()}`, 10_000, 1)
    }
    const readerId = randomUUID()
    const viewer = (projectIds) => ({ baseEntitled: true, bypass: false, organizationRole: 'member',
      uoaMembershipVerified: false, userId: readerId, projectIds: new Set(projectIds), visibleAgentIds: new Set(),
      team: { teamId: target.team.id, projectIds: new Set(target.projects.map(project => project.id)),
        agentIds: new Set() } })
    const allProjects = target.projects.map(project => project.id)
    return { target, fixture: { targetPages: 10_000, independentOrganizations: 4,
      independentPages: 40_000, targetProjects: 20, revisionsPerNonfolderPage: 1 },
    cases: [
      { name: 'global', input: { organizationId: target.organization.id, viewer: viewer(allProjects), limit: 50 } },
      { name: 'project', input: { organizationId: target.organization.id,
        viewer: viewer(allProjects), projectId: allProjects[3], limit: 50 } },
      { name: 'sparse-project-access', input: { organizationId: target.organization.id,
        viewer: viewer([allProjects[3]]), limit: 50 } },
    ] }
  }
  // The owner receives cleanup before the first write, including partial seeds.
  const cleanup = async () => {
    const failures = []
    for (const id of organizationIds) {
      try {
        await prisma.$transaction(async tx => {
          // ProjectOwningTeam restricts the project -> team -> project cascade.
          await tx.project.updateMany({ where: { organizationId: id }, data: { teamId: null } })
          await tx.organization.deleteMany({ where: { id } })
        }, { maxWait: 5000, timeout: 120_000 })
        organizationIds.delete(id)
      }
      catch (error) { failures.push(error) }
    }
    if (failures.length) throw new AggregateError(failures, 'Latest fixture organization cleanup failed')
  }
  return { seed, cleanup, get remainingOrganizationIds() { return [...organizationIds] } }
}
