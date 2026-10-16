/** Completed synthetic measurement ownership; never a product cleanup endpoint. */
export const cleanupContactDepthFixture = (prisma, owner) => prisma.$transaction(async tx => {
  const [project, team] = await Promise.all([
    tx.project.findUnique({ where: { id: owner.projectId }, select: { organizationId: true } }),
    tx.team.findUnique({ where: { id: owner.teamId }, select: { projectId: true } }),
  ])
  if ((project && project.organizationId !== owner.organizationId) || (team && team.projectId !== owner.projectId)) {
    throw new Error('Contact measurement fixture anchors do not match their allocated owner')
  }
  const liveWork = await tx.queueJob.count({ where: {
    status: { in: ['pending', 'processing'] }, payload: { path: ['organizationId'], equals: owner.organizationId },
  } })
  if (liveWork) throw new Error('Contact measurement fixture has live work; cleanup must wait for its owner')
  const deleted = await tx.organization.deleteMany({ where: { id: owner.organizationId } })
  return { success: true, deletedOrganizations: deleted.count }
})
