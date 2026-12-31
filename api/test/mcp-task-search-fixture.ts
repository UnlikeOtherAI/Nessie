import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { captureHumanAuthorityReference } from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import {
  createLivePersonDisplayResolver, isProjectAccessibleToUser, projectTaskVisibilityFor, seedDefaultBoard,
} from '@nessie/team-admin'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { checkPolicy } from '../src/services/policy.js'
import { getTask } from '../src/services/tasks.js'

/**
 * One organisation with two teams for `nessie_task_search` and the ticket's
 * documents. Team A has Work (Ben and Carol are members) and Secret (nobody
 * but its organisation admin, Owen, reaches it); team B has Sibling (Owen).
 * Work's default board holds four epics and 400 tickets with types, labels,
 * assignees, due dates and a Linear source. Hidden candidates share the
 * searched words: tickets a private run derived on the same board (inside the
 * scan budget), Secret's and Sibling's.
 */
export const VISIBLE_TICKETS = 400
const STATUSES = ['inbox', 'assigned', 'in_progress', 'review', 'done'] as const
const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const
const ENGLISH = 'Fix the checkout total when a voucher and a gift card combine'

export const seedTaskSearchWorld = async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID().slice(0, 8)
  const users = await Promise.all(['Ben Novák', 'Carol Smith', 'Owen Admin'].map(displayName =>
    prisma.user.create({ data: { displayName, email: `${randomUUID()}@task-search.test` } })))
  const [ben, carol, owen] = users as [typeof users[number], typeof users[number], typeof users[number]]
  const org = await prisma.organization.create({ data: { name: `task-search-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: ben.id, role: 'member' },
    { organizationId: org.id, userId: carol.id, role: 'member' },
    { organizationId: org.id, userId: owen.id, role: 'admin' },
  ] })
  const teamWith = async (name: string, members: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: members.map(userId => ({ teamId: team.id, userId, role: 'member' })) })
    return { team, home }
  }
  const a = await teamWith(`Team A ${suffix}`, [ben.id, carol.id, owen.id])
  const b = await teamWith(`Team B ${suffix}`, [owen.id])
  const project = async (teamId: string, name: string) => {
    const created = await prisma.project.create({ data: { organizationId: org.id, teamId, name } })
    await seedDefaultBoard(prisma, created)
    const board = await prisma.board.findFirstOrThrow({ where: { projectId: created.id, isDefault: true } })
    return { ...created, board }
  }
  const work = await project(a.team.id, 'Work')
  const secret = await project(a.team.id, 'Secret')
  const sibling = await project(b.team.id, 'Sibling')
  await prisma.projectMember.createMany({ data: [
    { projectId: work.id, userId: ben.id }, { projectId: work.id, userId: carol.id },
    { projectId: sibling.id, userId: owen.id },
  ] })
  const typeOf = async (boardId: string, key: 'bug' | 'feature' | 'epic') =>
    (await prisma.taskType.findFirstOrThrow({ where: { boardId, systemNameKey: key } })).id
  const types = { bug: await typeOf(work.board.id, 'bug'), feature: await typeOf(work.board.id, 'feature'),
    epic: await typeOf(work.board.id, 'epic') }
  const labels = await Promise.all(['frontend', 'payments'].map(name => prisma.taskLabel.create({ data: {
    organizationId: org.id, projectId: work.id, boardId: work.board.id, name, normalizedName: name,
  } })))
  const agent = await prisma.agent.create({ data: { name: 'Release helper', visibility: 'team',
    organizationId: org.id, teamId: a.team.id } })

  // A run in a private room Ben is not in: what it derived is not his to find.
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: a.team.id,
    projectId: a.home.id, label: 'Private room', slug: `private-${suffix}`, visibility: 'private' } })
  const thread = await prisma.thread.create({ data: { channelId: room.id } })
  const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'running' } })

  const sourceActor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: ben.id },
    tenant: { organizationId: org.id, teamId: a.team.id }, actionContext: { requestId: randomUUID() } })
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId: org.id,
    selectedTeamId: a.team.id, ownerUserId: ben.id, provider: 'linear', externalAccountId: randomUUID(),
    externalTenantId: randomUUID(), grantedScopes: ['read'] } })
  const epoch = await prisma.boardSourceAuthorityEpoch.create({ data: { connectionId: connection.id,
    organizationId: org.id, teamId: a.team.id, ownerUserId: ben.id,
    authorizerOrigin: captureHumanAuthorityReference(sourceActor), accessTokenCiphertext: 'synthetic-not-opened',
    keyVersion: 'legacy' } })
  await prisma.boardSourceConnection.update({ where: { id: connection.id },
    data: { currentAuthorityEpochId: epoch.id } })
  const source = await prisma.boardSource.create({ data: { organizationId: org.id, projectId: work.id,
    boardId: work.board.id, connectionId: connection.id, provider: 'linear', name: 'ENG',
    container: { teamId: randomUUID(), teamKey: 'ENG' }, containerKey: randomUUID(), writeMode: 'read_write',
    createdByUserId: ben.id } })

  const now = Date.now()
  const at = (slot: number) => new Date(now - 60_000 - slot * 1000)
  const epics = [0, 1, 2, 3].map(() => randomUUID())
  const visible = Array.from({ length: VISIBLE_TICKETS }, () => randomUUID())
  const czech = (i: number) => i % 50 === 7
  await prisma.task.createMany({ data: [
    ...epics.map((id, n) => ({ id, organizationId: org.id, projectId: work.id, boardId: work.board.id,
      title: `Checkout reliability epic ${n}`, typeId: types.epic, status: 'in_progress' as const,
      updatedAt: new Date(now - n * 1000) })),
    ...visible.map((id, i) => ({
      id, organizationId: org.id, projectId: work.id, boardId: work.board.id,
      title: czech(i) ? `Opravit přihlášení přes jednotné přihlašování ${i}` : `${ENGLISH} ${i}`,
      purpose: 'Customers pay the right amount.', detail: 'A long description the search card leaves out. '.repeat(40),
      status: STATUSES[i % STATUSES.length], priority: PRIORITIES[i % PRIORITIES.length],
      typeId: i % 10 === 9 ? null : i % 2 ? types.bug : types.feature,
      parentTaskId: i % 2 === 0 ? epics[i % 4] : null, parentPosition: i % 2 === 0 ? i : null,
      assigneeUserId: i % 3 === 0 ? ben.id : null, assigneeAgentId: i % 3 === 1 ? agent.id : null,
      dueDate: i % 4 === 0 ? new Date(now + 86_400_000) : null,
      updatedAt: at(i * 2),
    })),
  ] })
  // Hidden candidates interleave with the visible order, so each page's scan meets some.
  const hiddenRun = Array.from({ length: 20 }, (_, k) => ({ id: randomUUID(), organizationId: org.id,
    projectId: work.id, boardId: work.board.id, title: `${ENGLISH} private run ${k}`, runId: run.id,
    updatedAt: at(k * 40 + 1) }))
  const hiddenProject = Array.from({ length: 30 }, (_, k) => ({ id: randomUUID(), organizationId: org.id,
    projectId: secret.id, boardId: secret.board.id, title: `${ENGLISH} secret ${k}`, updatedAt: at(k * 25 + 1) }))
  const siblingTickets = Array.from({ length: 10 }, (_, k) => ({ id: randomUUID(), organizationId: org.id,
    projectId: sibling.id, boardId: sibling.board.id, title: `${ENGLISH} sibling ${k}`, updatedAt: at(k * 70 + 1) }))
  const secretEpic = randomUUID()
  await prisma.task.createMany({ data: [...hiddenRun, ...hiddenProject, ...siblingTickets,
    { id: secretEpic, organizationId: org.id, projectId: secret.id, boardId: secret.board.id,
      title: 'Secret epic', typeId: await typeOf(secret.board.id, 'epic'), updatedAt: at(5) }] })
  await prisma.taskLabelLink.createMany({ data: visible.flatMap((taskId, i) =>
    i % 3 === 2 ? [] : labels.map(label => ({ taskId, labelId: label.id }))) })
  await prisma.taskExternalLink.createMany({ data: visible.flatMap((taskId, i) => i % 4 !== 1 ? [] : [{
    organizationId: org.id, sourceId: source.id, taskId, externalId: randomUUID(), externalKey: `ENG-${2000 + i}`,
    externalUrl: `https://linear.app/acme/issue/ENG-${2000 + i}`, inboundFingerprint: 'fixture',
    outboundFingerprint: 'fixture' }]) })

  // Documents: one readable page, one in a space Ben can read until it turns private, one of Carol's own.
  await seedDefaultPolicies(prisma, org.id, ben.id)
  const provider = createNativeKnowledgeProvider(prisma)
  const space = (name: string, visibility: 'private' | 'project', userId?: string) => prisma.knowledgeSpace.create({
    data: { organizationId: org.id, projectId: work.id, teamId: a.team.id, name, createdBy: ben.id, visibility,
      userId: userId ?? null } })
  const [workSpace, handbookSpace, carolSpace] = await Promise.all([space('Work documents', 'project'),
    space('Release handbook', 'project'), space('Carol’s notes', 'private', carol.id)])
  const page = (spaceId: string, title: string, author: string) => provider.createPage({ organizationId: org.id,
    spaceId, title, kind: 'document', body: '<p>Body</p>', authorId: author, authorType: 'user', createdBy: author })
  const documents = { plan: await page(workSpace.id, 'Checkout plan', ben.id),
    handbook: await page(handbookSpace.id, 'Release handbook', ben.id),
    carolNotes: await page(carolSpace.id, 'Carol’s private notes', carol.id) }
  const linkedTicket = visible[0]!
  for (const pageId of [documents.plan.id, documents.carolNotes.id, documents.handbook.id]) {
    await prisma.taskDocumentLink.create({ data: { taskId: linkedTicket, pageId, createdBy: ben.id } })
  }

  const access = createKnowledgeAccess({ prisma, knowledgeProvider: provider } as unknown as
    Parameters<typeof createKnowledgeAccess>[0])
  const personDisplays = createLivePersonDisplayResolver()
  const contextFor = (
    userId: string, teamId: string, credentialId: string,
    scopes: McpToolContext['scopes'] = ['boards_read', 'documents_read'],
  ): McpToolContext => {
    const admin = userId === owen.id
    const actorContext: AuthorizedActionContext = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: [admin ? 'admin' : 'member'] },
      tenant: { organizationId: org.id, teamId, projectId: teamId === a.team.id ? a.home.id : b.home.id },
      actionContext: { requestId: randomUUID(), agentCredentialId: credentialId },
    })
    const viewer = { isOrganizationAdmin: admin, organizationId: org.id, teamId, userId }
    return {
      actorContext, prisma, scopes, personDisplays, cursorSecret: 'synthetic-task-search-cursor-secret',
      searchableProjectIds: createRequestHelpers(prisma).searchableProjectIds,
      encryptionKeyRing: { activeVersion: 'test', keys: { test: 'synthetic-task-search-key' } },
      checkPolicy: (client, actor, resourceType, action) => checkPolicy(client, actor, resourceType, action),
      getTask: async id => getTask(prisma, id, org.id,
        { ...await projectTaskVisibilityFor(prisma, viewer), sourceActor: actorContext },
        userId, undefined, personDisplays) as never,
      isProjectAccessibleToActor: async (_actor, projectId) => isProjectAccessibleToUser(prisma, viewer, projectId),
      knowledge: { buildDisclosureViewer: access.buildDisclosureViewer, buildViewer: access.buildViewer,
        filterReadablePages: access.filterReadablePages, provider: access.provider },
      spreadsheet: null,
      taskEventOrigin: { kind: 'token', keyId: credentialId },
    }
  }
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } })
    await prisma.$disconnect()
  }
  return { prisma, org, ben, carol, owen, teamA: a.team, teamB: b.team, work, secret, sibling, types, agent,
    epics, visible, czech, hiddenRun, hiddenProject, siblingTickets, secretEpic, documents, linkedTicket,
    contextFor, cleanup }
}
