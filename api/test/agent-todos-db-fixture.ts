import { randomUUID } from 'node:crypto'

import { Prisma, PrismaClient } from '@prisma/client'
import { parseOrganizationId, parseProjectId, parseTeamId,
  type OrganizationId, type ProjectId, type TeamId } from '@nessie/schemas'
import { createAgentRecord } from '@nessie/team-admin'

import { bindHarnessPrismaToSession, createOriginalContentSessionFixture } from './original-session-content-fixture.js'
import { originalContentSuiteFixture } from './original-content-suite-fixture.js'

export const originalForTodoSuite = originalContentSuiteFixture()
export type Original = Awaited<ReturnType<typeof createOriginalContentSessionFixture>>

export type Seed = {
  original: Original
  runAs: <T>(body: () => Promise<T>) => Promise<T>
  agentId: string
  avatarAttachmentId: string
  otherAgentId: string
  organizationId: OrganizationId
  otherOrganizationId: OrganizationId
  otherSession: Original['session']
  projectId: ProjectId
  teamId: TeamId
  userId: string
}

export const editorFor = (value: Seed) => ({ organizationId: value.organizationId, userId: value.userId })

export const templateSteps = [{ instructions: 'Gather the facts.', key: 'gather-facts', title: 'Gather facts' }]

export const withAgentTodoDatabase = async (run: (prisma: PrismaClient, value: Seed) => Promise<void>) => {
  const original = originalForTodoSuite()
  const prisma = bindHarnessPrismaToSession(original.prisma, original.run)
  const { session } = original
  const organizationId = parseOrganizationId(session.claims.org)
  const teamId = parseTeamId(session.claims.team)
  const otherOrganization = original.addOrganization()
  const subject = session.claims.uoaIdentity?.subject
  if (!subject) throw new Error('The original owner session needs its UOA subject.')
  const otherSession = await original.login(otherOrganization.teams[0]!, subject, otherOrganization.organizationId)
  if (otherSession.claims.sub !== session.claims.sub) {
    throw new Error('The same original UOA subject must resolve to the same product person across organizations.')
  }
  const userId = session.claims.sub
  const projectId = parseProjectId(randomUUID())
  const avatarAttachmentId = randomUUID()
  let agentId = ''
  let otherAgentId = ''

  await original.run(async () => {
    await original.prisma.project.create({ data: { id: projectId, name: 'Agent to-dos storage', organizationId,
      teamId } })
    await original.prisma.attachment.create({ data: {
      filename: 'agent-todos-avatar.png', id: avatarAttachmentId, kind: 'image', mime: 'image/png',
      organizationId, sizeBytes: 1n, storageKey: `agent-todos/${avatarAttachmentId}`, uploaderId: userId,
    } })
    const agent = await createAgentRecord(original.prisma, { name: 'Todo agent', organizationId, projectId,
      ownerUserId: userId, role: 'assistant', teamId })
    const otherAgent = await createAgentRecord(original.prisma, { name: 'Other todo agent', organizationId, projectId,
      ownerUserId: userId, role: 'assistant', teamId })
    agentId = agent.id
    otherAgentId = otherAgent.id
  })

  const value: Seed = { original, runAs: (body) => original.runSession(session, body),
    agentId, avatarAttachmentId, otherAgentId, organizationId,
    otherOrganizationId: parseOrganizationId(otherSession.claims.org), otherSession, projectId, teamId, userId }
  try {
    await run(prisma, value)
  } finally {
    await original.run(async () => {
      await original.prisma.agentTodo.deleteMany({ where: { organizationId } })
      await original.prisma.agentTodoTemplate.deleteMany({ where: { organizationId } })
      await original.prisma.knowledgeSpace.deleteMany({ where: { organizationId } })
      await original.prisma.agent.deleteMany({ where: { id: { in: [agentId, otherAgentId] } } })
      await original.prisma.project.deleteMany({ where: { id: projectId } })
    })
  }
}

export const isForeignKeyViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && ['P2003', 'P2004'].includes(error.code)

export const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

export const isTemplateVersionPinViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2004'
