import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'

/**
 * One team with a guest in it (docs/standards/project-guests.md). The guest is
 * in `inside` only; `outside` is a public project every member reads. Each half
 * holds the same things, and every name and text in the half the guest does not
 * have carries `secret`, so a test can say "none of it came out".
 */
export type GuestTeam = Awaited<ReturnType<typeof guestTeam>>

export const guestTeam = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const run = randomUUID().slice(0, 8)
  /** On everything the guest may not see, and on nothing else. */
  const secret = `hidden${run}`
  /** On everything the guest may see, and on nothing else. */
  const shared = `shown${run}`
  const organization = await prisma.organization.create({ data: { name: `guest-team-${run}` } })
  const organizationId = organization.id
  const userIds: string[] = []
  t.after(async () => {
    try {
      await prisma.knowledgeSpace.deleteMany({ where: { organizationId } })
      await prisma.attachment.deleteMany({ where: { organizationId } })
      await prisma.task.deleteMany({ where: { organizationId } })
      await prisma.channel.deleteMany({ where: { organizationId } })
      await prisma.agent.deleteMany({ where: { organizationId } })
      await prisma.project.updateMany({ where: { organizationId }, data: { teamId: null } })
      await prisma.organization.delete({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    } finally { await prisma.$disconnect() }
  })

  const person = async (displayName: string, role: 'owner' | 'member') => {
    const user = await prisma.user.create({
      data: { displayName, email: `${displayName.toLowerCase().replace(/\W+/g, '-')}-${randomUUID()}@example.test` },
    })
    userIds.push(user.id)
    await prisma.organizationMember.create({ data: { organizationId, userId: user.id, role } })
    return user.id
  }
  const owner = await person(`Owner ${shared}`, 'owner')
  const guest = await person(`Guest ${shared}`, 'member')
  /** A colleague who shares nothing with the guest; their very name is the team's own business. */
  const colleague = await person(`Colleague ${secret}`, 'member')

  const anchor = await prisma.project.create({ data: { organizationId, name: 'Team', channelRoot: true } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Team' } })
  await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [owner, guest, colleague].map((userId) => ({ teamId: team.id, userId })) })
  await prisma.guestSetup.create({ data: { teamId: team.id, userId: guest, standingId: `standing-${run}` } })

  const room = async (label: string, projectId: string, members: string[], extra: Record<string, unknown> = {}) => {
    const channel = await prisma.channel.create({ data: {
      organizationId, projectId, teamId: team.id, visibility: 'public', label,
      slug: `${label.toLowerCase().replace(/\W+/g, '-')}-${randomUUID().slice(0, 6)}`, topic: label, ...extra,
    } })
    await prisma.channelMember.createMany({ data: members.map((userId) => ({ channelId: channel.id, userId })) })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: label } })
    const message = await prisma.message.create({ data: {
      threadId: thread.id, role: 'user', userId: members[0], content: `canary message in ${label}`,
    } })
    return { channelId: channel.id, threadId: thread.id, messageId: message.id }
  }
  const document = async (name: string, projectId: string, visibility: 'project' | 'organization' | 'private') => {
    const space = await prisma.knowledgeSpace.create({ data: {
      organizationId, projectId, name: `canary space ${name}`, description: name, createdBy: owner, visibility,
    } })
    const page = await prisma.knowledgePage.create({ data: {
      organizationId, projectId, spaceId: space.id, title: `canary page ${name}`, summary: name, createdBy: owner,
      status: 'published', visibility,
      versions: { create: { versionNumber: 1, body: `canary body ${name}`, authorType: 'user', authorId: owner } },
    }, include: { versions: true } })
    const version = page.versions[0]!.id
    await prisma.knowledgePage.update({
      where: { id: page.id }, data: { publishedVersionId: version, openVersionId: version },
    })
    return { spaceId: space.id, pageId: page.id, versionId: version }
  }

  /** A project with one of everything, all of it marked. */
  const half = async (mark: string, visibility: 'public' | 'protected', members: string[], assignee: string) => {
    const project = await prisma.project.create({ data: {
      organizationId, teamId: team.id, name: `canary project ${mark}`, description: mark, visibility,
      members: { create: members.map((userId) => ({ userId, role: userId === owner ? 'owner' : 'member' })) },
    } })
    const board = await prisma.board.create({ data: {
      organizationId, projectId: project.id, name: `canary board ${mark}`, position: 0, isDefault: true,
      columns: { create: { organizationId, name: `canary column ${mark}`, category: 'todo', position: 0 } },
    } })
    const agent = await prisma.agent.create({ data: {
      organizationId, teamId: team.id, name: `canary agent ${mark}`, role: 'assistant', visibility: 'team',
      ownerUserId: owner,
    } })
    const open = await room(`canary room ${mark}`, project.id, members)
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: open.channelId } })
    const task = await prisma.task.create({ data: {
      organizationId, projectId: project.id, boardId: board.id, title: `canary ticket ${mark}`,
      detail: `canary detail ${mark}`, ownerUserId: owner, createdByUserId: owner, assigneeUserId: assignee,
    } })
    const iteration = await prisma.iteration.create({ data: {
      organizationId, projectId: project.id, name: `canary sprint ${mark}`, position: 0,
    } })
    const docs = await document(mark, project.id, 'project')
    const file = (link: { messageId: string } | { taskId: string } | { knowledgePageId: string }) =>
      prisma.attachment.create({ data: { organizationId, uploaderId: owner, filename: `canary-file-${mark}.txt`,
        kind: 'file', mime: 'text/plain', sizeBytes: 1n, storageKey: `guest-team/${randomUUID()}`, ...link } })
    await file({ messageId: open.messageId })
    await file({ knowledgePageId: docs.pageId })
    const attachment = await file({ taskId: task.id })
    return { projectId: project.id, boardId: board.id, agentId: agent.id, taskId: task.id, iterationId: iteration.id,
      attachmentId: attachment.id, ...open, ...docs }
  }
  const inside = await half(shared, 'protected', [owner, guest], guest)
  const outside = await half(secret, 'public', [owner, colleague], colleague)
  // What the team keeps to itself, next to the two projects.
  const general = await room(`canary general ${secret}`, anchor.id, [owner, colleague])
  const direct = await room(`canary direct ${secret}`, anchor.id, [owner, colleague],
    { type: 'dm', dmKey: `dm:${randomUUID()}` })
  const openDocs = await document(`everyone ${secret}`, outside.projectId, 'organization')
  // Inside the guest's own project, but closed to them as to any member who is not in it.
  const closedRoom = await room(`canary closed ${secret}`, inside.projectId, [owner, colleague],
    { visibility: 'private' })
  const closedDocs = await document(`private ${secret}`, inside.projectId, 'private')
  // The guest's own direct message with the owner. Its row sits in the team's home
  // project, an ordinary named one the guest is not in, so its name must not come out.
  const home = await prisma.project.create({ data: { organizationId, teamId: team.id, name: `Home ${secret}` } })
  const ownDirect = await room(`canary own direct ${shared}`, home.id, [owner, guest],
    { type: 'dm', dmKey: `dm:${randomUUID()}` })
  const loose = (title: string, ownerUserId: string) => prisma.task.create({ data: {
    organizationId, teamId: team.id, title: `canary ticket ${title}`, ownerUserId, createdByUserId: ownerUserId,
  } }).then((row) => row.id)
  const teamTaskId = await loose(`of nobody's project ${secret}`, owner)
  const ownTaskId = await loose(`of their own ${shared}`, guest)

  return {
    prisma, organizationId, teamId: team.id, anchorId: anchor.id, secret, shared,
    owner, guest, colleague, inside, outside, general, direct, openDocs, closedRoom, closedDocs, ownDirect,
    teamTaskId, ownTaskId,
  }
}
