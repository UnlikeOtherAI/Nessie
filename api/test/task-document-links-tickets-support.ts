import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { projectInTeamWhere } from '@nessie/db'
import { createNativeKnowledgeProvider, type KnowledgeProvider, type SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext, DocumentLinkedTickets } from '@nessie/schemas'
import {
  listDocumentLinkedTickets, TaskDocumentLinkError, type TaskDocumentLinkContext,
} from '@nessie/team-admin'

/**
 * The world the reverse ticket–document read is checked in: one organisation
 * with team A (projects Launch, Protected and Ops) and its sibling team B
 * (project Bravo), and the people the ontology evaluation names (Ada a Launch
 * and Ops member, Pia the Protected project's only member, Pam and Sam team
 * members in no project, Dev in team B, Owen the organisation owner).
 * Readers are built from these rows, so moving a project between teams or
 * changing a membership changes the next read exactly as it would in the app.
 */
export type LinkedTicketsWorld = Awaited<ReturnType<typeof seedLinkedTicketsWorld>>
export type Person = 'ada' | 'pia' | 'pam' | 'sam' | 'dev' | 'owen'

export const seedLinkedTicketsWorld = async () => {
  const prisma = new PrismaClient()
  const provider = createNativeKnowledgeProvider(prisma)
  const suffix = randomUUID().slice(0, 8)
  const organization = await prisma.organization.create({ data: { name: `linked-tickets-${suffix}` } })
  const organizationId = organization.id
  const names: Person[] = ['ada', 'pia', 'pam', 'sam', 'dev', 'owen']
  const users = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await prisma.user.create({
    data: { displayName: name, email: `${name}-${suffix}@linked-tickets.test` },
  })).id] as const))) as Record<Person, string>
  await prisma.organizationMember.createMany({ data: names.map((name) => ({
    organizationId, userId: users[name], role: name === 'owen' ? 'owner' as const : 'member' as const,
  })) })
  const project = (name: string) => prisma.project.create({ data: { organizationId, name: `${name}-${suffix}` } })
  const [launch, guarded, ops, bravo] = await Promise.all(
    [project('Launch'), project('Protected'), project('Ops'), project('Bravo')])
  const teamA = await prisma.team.create({ data: { projectId: launch.id, name: `A-${suffix}` } })
  const teamB = await prisma.team.create({ data: { projectId: bravo.id, name: `B-${suffix}` } })
  await prisma.project.updateMany({
    where: { id: { in: [launch.id, guarded.id, ops.id] } }, data: { teamId: teamA.id },
  })
  await prisma.project.update({ where: { id: bravo.id }, data: { teamId: teamB.id } })
  await prisma.projectMember.createMany({ data: [
    { projectId: launch.id, userId: users.ada }, { projectId: ops.id, userId: users.ada },
    { projectId: guarded.id, userId: users.pia }, { projectId: bravo.id, userId: users.dev },
  ] })
  const space = (name: string, projectId: string, teamId: string, visibility: 'project' | 'organization') =>
    prisma.knowledgeSpace.create({
      data: { organizationId, projectId, teamId, name, visibility, createdBy: users.ada },
    })
  const [launchDocs, everyone, bravoDocs] = await Promise.all([
    space('Launch Documents', launch.id, teamA.id, 'project'),
    space('Everyone', launch.id, teamA.id, 'organization'),
    space('Bravo Documents', bravo.id, teamB.id, 'organization'),
  ])
  return {
    prisma, provider, organizationId, users,
    teams: { a: teamA.id, b: teamB.id },
    projects: { launch: launch.id, guarded: guarded.id, ops: ops.id, bravo: bravo.id },
    spaces: { launchDocs: launchDocs.id, everyone: everyone.id, bravoDocs: bravoDocs.id },
    names,
  }
}

export const teardownLinkedTicketsWorld = async (world: LinkedTicketsWorld) => {
  await world.prisma.organization.delete({ where: { id: world.organizationId } })
  await world.prisma.user.deleteMany({ where: { id: { in: Object.values(world.users) } } })
  await world.prisma.$disconnect()
}

export const createDocument = (
  world: LinkedTicketsWorld, spaceId: string, title: string, kind: 'document' | 'folder' = 'document',
  parentPageId?: string,
) => world.provider.createPage({ organizationId: world.organizationId, spaceId, title, kind, parentPageId,
  body: kind === 'folder' ? null : `<p>${title}</p>`, authorId: world.users.ada, authorType: 'user',
  createdBy: world.users.ada })

export const createTicket = async (
  world: LinkedTicketsWorld, projectId: string, title: string, assignee?: Person,
) => (await world.prisma.task.create({ data: { organizationId: world.organizationId, projectId, title,
  assigneeUserId: assignee ? world.users[assignee] : null } })).id

const BASE = Date.UTC(2026, 9, 21, 9)

/** A stored link at a fixed time, so order is decided by the fixture and not by the clock. */
export const seedLink = (world: LinkedTicketsWorld, taskId: string, pageId: string, minute: number) =>
  world.prisma.taskDocumentLink.create({ data: { taskId, pageId, createdBy: world.users.ada,
    createdAt: new Date(BASE + minute * 60_000) } })

/** A person reading with one team selected, built from the current rows. */
export const readerFor = async (
  world: LinkedTicketsWorld, person: Person, team: 'a' | 'b', options: { entitled?: boolean } = {},
): Promise<TaskDocumentLinkContext> => {
  const { prisma, organizationId } = world
  const userId = world.users[person]
  const teamId = world.teams[team]
  const admin = person === 'owen'
  const teamProjectIds = (await prisma.project.findMany({
    where: { organizationId, deletedAt: null, ...projectInTeamWhere(teamId) }, select: { id: true },
  })).map((row) => row.id)
  const memberProjectIds = admin ? teamProjectIds : (await prisma.projectMember.findMany({
    where: { userId, projectId: { in: teamProjectIds } }, select: { projectId: true },
  })).map((row) => row.projectId)
  const viewer: SpaceViewer = {
    team: { teamId, projectIds: new Set(teamProjectIds), agentIds: new Set() },
    baseEntitled: options.entitled ?? true, bypass: false, organizationRole: admin ? 'owner' : 'member',
    uoaMembershipVerified: false, userId, projectIds: new Set(memberProjectIds), visibleAgentIds: new Set(),
    disclosureViewer: { kind: 'user', userId, scopes: [
      { scopeType: 'organization', scopeId: organizationId },
      ...memberProjectIds.map((projectId) => ({ scopeType: 'project', scopeId: projectId })),
      { scopeType: 'user', scopeId: userId },
    ] },
  }
  const actorContext = {
    actionContext: { requestId: `linked-tickets-${person}`, teamId },
    actor: { actorId: userId, actorType: 'user', roles: [admin ? 'owner' : 'member'] },
    tenant: { organizationId, projectId: world.projects.launch, teamId },
  } as unknown as AuthorizedActionContext
  return { prisma, provider: world.provider as KnowledgeProvider, viewer,
    actor: { organizationId, userId, teamId, isOrganizationAdmin: admin }, actorContext }
}

/** Every page of the read, as sent, or the refusal it answered with. */
export const walk = async (
  context: TaskDocumentLinkContext, pageId: string, limit = 20,
): Promise<DocumentLinkedTickets[] | string> => {
  const pages: DocumentLinkedTickets[] = []
  let after: string | undefined
  try {
    for (;;) {
      const page = await listDocumentLinkedTickets(context, pageId, { limit, after })
      pages.push(page)
      if (!page.next) return pages
      after = page.next
    }
  } catch (error) {
    if (error instanceof TaskDocumentLinkError) return error.code
    throw error
  }
}

/** The ticket titles a person sees on a document, in order, or the refusal. */
export const titlesFor = async (
  world: LinkedTicketsWorld, person: Person, team: 'a' | 'b', pageId: string,
): Promise<string[] | string> => {
  const pages = await walk(await readerFor(world, person, team), pageId)
  if (typeof pages === 'string') return pages
  return pages.flatMap((page) => page.tickets.map((ticket) => ticket.title ?? ''))
}
