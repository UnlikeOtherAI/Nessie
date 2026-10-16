import { randomUUID } from 'node:crypto'
import type { PrismaClient, Prisma } from '@prisma/client'

/** Synthetic product-owned data only; each invocation owns its organization. */
export const seedThreadActivityPerformance = async (
  prisma: PrismaClient,
  options: { roots?: number; replies?: number; bodyBytes?: number; restricted?: boolean } = {},
) => {
  const organization = await prisma.organization.create({ data: { name: `perf03-${randomUUID()}` } })
  const names = ['Selected', 'Independent']
  const projects = await Promise.all(names.map((name) => prisma.project.create({ data: {
    organizationId: organization.id, name: `${name} Threads fixture`,
  } })))
  const teams = await Promise.all(names.map((name, index) =>
    prisma.team.create({ data: { name, projectId: projects[index]!.id } })))
  await Promise.all(projects.map((project, index) => prisma.project.update({
    where: { id: project.id }, data: { teamId: teams[index]!.id },
  })))
  const users = await Promise.all(['Reader', 'Other author'].map((displayName) =>
    prisma.user.create({ data: { displayName, email: `perf03-${randomUUID()}@example.test` } })))
  await prisma.organizationMember.createMany({ data: users.map((user, index) => ({
    organizationId: organization.id, userId: user.id, role: index === 0 ? 'member' : 'admin',
  })) })
  await prisma.teamMember.createMany({ data: teams.flatMap((team) => users.map((user) => ({
    teamId: team.id, userId: user.id,
  }))) })
  const channels = await Promise.all(teams.flatMap((team, index) =>
    [false, true].map((dm) => prisma.channel.create({ data: {
      organizationId: organization.id, projectId: projects[index]!.id, teamId: team.id,
      type: dm ? 'dm' : 'standard', visibility: dm ? 'private' : 'public',
      label: `${index === 0 ? 'Selected' : 'Independent'} ${dm ? 'DM' : 'room'}`,
      slug: dm ? null : `perf03-room-${index}`,
      members: { create: users.map((user) => ({ userId: user.id })) },
    } }))))
  const privateChannel = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: projects[0]!.id, teamId: teams[0]!.id,
    label: 'Private source', slug: 'perf03-private-source', visibility: 'private',
    members: { create: { userId: users[1]!.id } },
  } })
  const threads = await Promise.all(channels.map((channel) => prisma.thread.create({ data: { channelId: channel.id } })))
  const rootIds: string[] = []
  const hiddenIds = new Set<string>()
  const messageRows: Prisma.MessageCreateManyInput[] = []
  const basisRows: Prisma.MessageBasisScopeCreateManyInput[] = []
  const sourceRows: Prisma.MessageDisclosureSourceCreateManyInput[] = []
  const grants: Prisma.DisclosureGrantCreateManyInput[] = []
  const base = new Date('2026-10-01T12:00:00.000Z').getTime()
  const restricted = options.restricted ?? true
  const count = options.roots ?? 35
  const replies = options.replies ?? 240
  const restrict = (messageId: string, granted: boolean) => {
    basisRows.push({ messageId, organizationId: organization.id, scopeType: 'user', scopeId: users[1]!.id })
    sourceRows.push({ messageId, organizationId: organization.id,
      sourceChannelId: privateChannel.id, sourceAuthorUserId: users[1]!.id })
    if (granted) grants.push({ organizationId: organization.id, messageId,
      grantedByUserId: users[1]!.id, audienceKind: 'user', audienceId: users[0]!.id })
    else hiddenIds.add(messageId)
  }
  for (let rootIndex = 0; rootIndex < count + 2; rootIndex += 1) {
    const thread = threads[rootIndex >= count ? 2 : rootIndex % 2]!
    const rootId = randomUUID()
    rootIds.push(rootId)
    messageRows.push({ id: rootId, threadId: thread.id, userId: users[0]!.id, role: 'user',
      content: `Root ${rootIndex} ` + 'r'.repeat(options.bodyBytes ?? 256),
      createdAt: new Date(base - 60_000), ...(restricted && rootIndex === 1 ? { deletedAt: new Date(base) } : {}),
    })
    if (restricted && rootIndex === 0) restrict(rootId, false)
    for (let index = 0; index < replies; index += 1) {
      const id = randomUUID()
      const own = restricted && (rootIndex === 2 || index % 5 === 0
        || (rootIndex === 6 && index >= replies - 4))
      messageRows.push({ id, rootMessageId: rootId, threadId: thread.id,
        userId: users[own ? 0 : 1]!.id, role: restricted && index % 19 === 0 ? 'system' : 'user',
        content: `Reply ${rootIndex}/${index} ` + 'x'.repeat(options.bodyBytes ?? 256),
        createdAt: new Date(base + Math.floor(rootIndex / 2) * 1_000 + Math.floor(index / 2) * 10),
        ...(restricted && index % 23 === 0 ? { deletedAt: new Date(base) } : {}),
      })
      if (restricted && (rootIndex === 7 || (rootIndex === 4 && index >= Math.max(0, replies - 220))
        || (rootIndex !== 6 && index >= replies - 7))) {
        restrict(id, rootIndex === 7 || (rootIndex === 5 && index === replies - 1))
      }
    }
  }
  for (let index = 0; index < messageRows.length; index += 500) {
    await prisma.message.createMany({ data: messageRows.slice(index, index + 500) })
  }
  await prisma.messageBasisScope.createMany({ data: basisRows })
  await prisma.messageDisclosureSource.createMany({ data: sourceRows })
  await prisma.disclosureGrant.createMany({ data: grants })
  await prisma.messageThreadFollow.createMany({ data: rootIds.flatMap((rootMessageId) => users.map((user) => ({
    rootMessageId, userId: user.id,
  }))) })
  const input = { organizationId: organization.id, teamId: teams[0]!.id, userId: users[0]!.id }
  return {
    input, rootIds, threads, channels, users, teams, hiddenIds,
    counts: { roots: rootIds.length, replies: rootIds.length * replies, basis: basisRows.length, grants: grants.length },
    cleanup: async () => {
      await prisma.message.deleteMany({ where: { thread: { channel: { organizationId: organization.id } } } })
      await prisma.thread.deleteMany({ where: { channel: { organizationId: organization.id } } })
      await prisma.channel.deleteMany({ where: { organizationId: organization.id } })
      await prisma.teamMember.deleteMany({ where: { teamId: { in: teams.map((team) => team.id) } } })
      await prisma.project.updateMany({ where: { id: { in: projects.map((project) => project.id) } },
        data: { teamId: null } })
      await prisma.team.deleteMany({ where: { id: { in: teams.map((team) => team.id) } } })
      await prisma.project.deleteMany({ where: { id: { in: projects.map((project) => project.id) } } })
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
    },
  }
}
