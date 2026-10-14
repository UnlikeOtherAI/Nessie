import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

export const seedWorkflowAudit = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `workflow-audit-${randomUUID()}` } })
  const extraUserIds: string[] = []
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@test.local`, displayName: 'Owner' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'A' } })
  const siblingProject = await prisma.project.create({ data: { organizationId: org.id, name: 'B' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'A' } })
  const sibling = await prisma.team.create({ data: { projectId: siblingProject.id, name: 'B' } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }
  const template = await prisma.workflowTemplate.create({ data: {
    organizationId: org.id, createdByActorId: user.id, createdByActorType: 'user', name: 'Workflow',
    graphJson: { steps: [{ id: 'read', type: 'tool', input: { toolName: 'state_get', key: 'k' } }] },
  } })
  const installation = await prisma.workflowInstallation.create({ data: { organizationId: org.id,
    teamId: team.id, workflowTemplateId: template.id, workflowTemplateVersion: 1,
    createdByActorId: user.id, createdByActorType: 'user', status: 'active', concurrency: { limit: 1, onOverlap: 'queue' } } })
  const other = await prisma.workflowInstallation.create({ data: { organizationId: org.id,
    teamId: sibling.id, workflowTemplateId: template.id, workflowTemplateVersion: 1,
    createdByActorId: user.id, createdByActorType: 'user' } })
  t.after(async () => {
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE topic = 'workflow.run.execute'
      AND payload->>'workflowRunId' IN (SELECT id::text FROM workflow_runs WHERE organization_id = ${org.id}::uuid)`
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, ...extraUserIds] } } })
    await prisma.$disconnect()
  })
  return { prisma, org, team, sibling, actor, installation, other, extraUserIds }
}

