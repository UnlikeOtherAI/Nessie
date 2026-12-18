import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { checkThoughtAudienceAccess } from '../src/services/thought-audience-access.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const memberId = '00000000-0000-4000-8000-000000000002'
const strangerId = '00000000-0000-4000-8000-000000000003'
const ownerId = '00000000-0000-4000-8000-000000000004'
const memberChannelId = '00000000-0000-4000-8000-000000000005'
const privateChannelId = '00000000-0000-4000-8000-000000000006'
const publicChannelId = '00000000-0000-4000-8000-000000000007'
const memberTeamId = '00000000-0000-4000-8000-000000000008'
const foreignTeamId = '00000000-0000-4000-8000-000000000009'
const memberProjectId = '00000000-0000-4000-8000-00000000000a'
const foreignProjectId = '00000000-0000-4000-8000-00000000000b'
const siblingTeamProjectId = '00000000-0000-4000-8000-00000000000c'
const siblingTeamChannelId = '00000000-0000-4000-8000-00000000000d'
const clientsChannelId = '00000000-0000-4000-8000-00000000000e'
const legacyClientsChannelId = '00000000-0000-4000-8000-00000000000f'
const siblingPrivateChannelId = '00000000-0000-4000-8000-000000000010'
const guestId = '00000000-0000-4000-8000-000000000011'
const guestProjectId = '00000000-0000-4000-8000-000000000012'
const guestChannelId = '00000000-0000-4000-8000-000000000013'

// Every audience below is in the member's selected team except the foreign
// ones, which belong to a sibling team of the same organisation.
const actorCtx = (actorId: string, roles: string[] = []): AuthorizedActionContext =>
  ({
    actor: { actorType: 'user', actorId, roles },
    tenant: { organizationId, teamId: memberTeamId },
  }) as unknown as AuthorizedActionContext

const projects = [
  { id: memberProjectId, organizationId, teamId: memberTeamId, members: [memberId], teams: [] as string[] },
  { id: foreignProjectId, organizationId, teamId: memberTeamId, members: [] as string[], teams: [] as string[] },
  { id: siblingTeamProjectId, organizationId, teamId: foreignTeamId, members: [memberId], teams: [] as string[] },
]
projects.push({ id: guestProjectId, organizationId, teamId: memberTeamId, members: [guestId, memberId], teams: [] })
const teamGuests = [{ teamId: memberTeamId, userId: guestId }]
/** The people the filter asks a team not to have as guests. */
const askedGuest = (value: unknown): string =>
  (value as { guestSetups: { none: { userId: string } } }).guestSetups.none.userId
const withoutGuest = (teamId: string | null, value: unknown): boolean =>
  !teamGuests.some((guest) => guest.teamId === teamId && guest.userId === askedGuest(value))

const ordinaryChannels = [
  { id: memberChannelId, projectId: memberProjectId, visibility: 'private', members: [memberId] },
  { id: privateChannelId, projectId: memberProjectId, visibility: 'private', members: [strangerId] },
  { id: publicChannelId, projectId: memberProjectId, visibility: 'public', members: [] },
  { id: guestChannelId, projectId: guestProjectId, visibility: 'public', members: [] },
  { id: siblingTeamChannelId, projectId: siblingTeamProjectId, visibility: 'public', members: [memberId] },
  { id: siblingPrivateChannelId, projectId: siblingTeamProjectId, visibility: 'private', members: [memberId] },
].map((channel) => ({ ...channel, organizationId, teamId: null, systemChannelType: null }))
const channels = [
  ...ordinaryChannels,
  // Public and joined deliberately: neither visibility nor stale membership
  // may admit a Clients-owned room to the ordinary memory-capture path.
  ...[null, memberProjectId].map((projectId, index) => ({
    id: index === 0 ? clientsChannelId : legacyClientsChannelId,
    organizationId, teamId: memberTeamId, projectId,
    systemChannelType: 'client_channel', visibility: 'public', members: [memberId],
  })),
]
const teamMembers = [{ teamId: memberTeamId, userId: memberId }, { teamId: foreignTeamId, userId: memberId }]

type ProjectFixture = typeof projects[number]
type ChannelFixture = typeof channels[number]
const conjunctions = <T>(value: T | T[]): T[] => Array.isArray(value) ? value : [value]

const matchesProject = (project: ProjectFixture, where: Prisma.ProjectWhereInput): boolean =>
  Object.entries(where).every(([key, value]) => {
    switch (key) {
      case 'AND': return conjunctions(value as Prisma.ProjectWhereInput).every((part) => matchesProject(project, part))
      case 'OR': return (value as Prisma.ProjectWhereInput[]).some((part) => matchesProject(project, part))
      case 'id': return project.id === value
      case 'organizationId': return project.organizationId === value
      case 'teamId': return project.teamId === value
      case 'deletedAt': return value === null
      case 'members': return project.members.includes((value as { some: { userId: string } }).some.userId)
      case 'teams': return project.teams.includes((value as { some: { id: string } }).some.id)
      case 'team': return withoutGuest(project.teamId, (value as { is: unknown }).is)
      default: throw new Error(`Unmodelled project predicate: ${key}`)
    }
  })

const matchesChannel = (channel: ChannelFixture, where: Prisma.ChannelWhereInput): boolean =>
  Object.entries(where).every(([key, value]) => {
    switch (key) {
      case 'AND': return conjunctions(value as Prisma.ChannelWhereInput).every((part) => matchesChannel(channel, part))
      case 'OR': return (value as Prisma.ChannelWhereInput[]).some((part) => matchesChannel(channel, part))
      case 'id': return channel.id === value
      case 'organizationId': return channel.organizationId === value
      case 'projectId': return channel.projectId === value
      case 'teamId': return channel.teamId === value
      case 'team': return withoutGuest(channel.teamId, (value as { is: unknown }).is)
      case 'type': return value === 'standard'
      case 'visibility': return channel.visibility === value
      case 'members': return channel.members.includes((value as { some: { userId: string } }).some.userId)
      case 'systemChannelType': {
        if (value === null || typeof value === 'string') return channel.systemChannelType === value
        assert.deepEqual(Object.keys(value as object), ['not'])
        // Prisma's nullable scalar NOT excludes SQL NULL; the explicit null
        // alternative in the ordinary-room predicate admits those rooms.
        return channel.systemChannelType !== null
          && channel.systemChannelType !== (value as { not: string }).not
      }
      case 'project': {
        const relation = value as { is: Prisma.ProjectWhereInput }
        assert.deepEqual(Object.keys(relation), ['is'])
        const project = projects.find((entry) => entry.id === channel.projectId)
        return project !== undefined && matchesProject(project, relation.is)
      }
      default: throw new Error(`Unmodelled channel predicate: ${key}`)
    }
  })

const prisma = {
  channel: {
    count: async ({ where }: { where: Prisma.ChannelWhereInput }) =>
      channels.filter((channel) => matchesChannel(channel, where)).length,
  },
  teamMember: {
    count: async ({ where }: { where: Prisma.TeamMemberWhereInput }) =>
      teamMembers.filter(
        (entry) => entry.teamId === where.teamId && entry.userId === where.userId,
      ).length,
  },
  project: {
    count: async ({ where }: { where: Prisma.ProjectWhereInput }) =>
      projects.filter((project) => matchesProject(project, where)).length,
  },
} as unknown as PrismaClient

const check = (actorId: string, audienceType: string, audienceId: string, roles: string[] = []) =>
  checkThoughtAudienceAccess(prisma, actorCtx(actorId, roles), {
    audienceType: audienceType as 'channel' | 'team' | 'project' | 'user' | 'organization',
    audienceId,
  })

test('a member can file a channel memory in a channel they belong to', async () => {
  assert.equal(await check(memberId, 'channel', memberChannelId), null)
})

test('a member cannot file a channel memory into a private channel they are not in', async () => {
  // Without this the audience id is just a string from the request body, so any
  // member could poison what agents recall for a channel they cannot even read.
  assert.equal(await check(memberId, 'channel', privateChannelId), 'AUDIENCE_FORBIDDEN')
})

test('a public channel is a legitimate memory audience for any member', async () => {
  assert.equal(await check(memberId, 'channel', publicChannelId), null)
})

test('team memories are the selected team’s alone, for a member of both', async () => {
  assert.equal(await check(memberId, 'team', memberTeamId), null)
  assert.equal(await check(memberId, 'team', foreignTeamId), 'AUDIENCE_FORBIDDEN')
})

test('project memories require project membership inside the selected team', async () => {
  assert.equal(await check(memberId, 'project', memberProjectId), null)
  assert.equal(await check(memberId, 'project', foreignProjectId), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(memberId, 'project', siblingTeamProjectId), 'AUDIENCE_FORBIDDEN')
})

test('another team’s channel is no memory audience, though public and joined', async () => {
  assert.equal(await check(memberId, 'channel', siblingTeamChannelId), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(memberId, 'channel', siblingPrivateChannelId), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(ownerId, 'channel', siblingPrivateChannelId, ['owner']), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(ownerId, 'channel', siblingTeamChannelId, ['owner']), 'AUDIENCE_FORBIDDEN')
})

test('a guest files memories in their own projects and nowhere else in the team', async () => {
  assert.equal(await check(guestId, 'channel', guestChannelId), null)
  assert.equal(await check(guestId, 'project', guestProjectId), null)
  assert.equal(await check(guestId, 'channel', publicChannelId), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(guestId, 'project', memberProjectId), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(guestId, 'team', memberTeamId), 'AUDIENCE_FORBIDDEN')
})

test('a private memory can only be filed against the actor themselves', async () => {
  assert.equal(await check(memberId, 'user', memberId), null)
  assert.equal(await check(memberId, 'user', strangerId), 'AUDIENCE_FORBIDDEN')
})

test('an organization memory must name the actor own organization', async () => {
  assert.equal(await check(memberId, 'organization', organizationId), null)
  assert.equal(
    await check(memberId, 'organization', '00000000-0000-4000-8000-0000000000ff'),
    'AUDIENCE_FORBIDDEN',
  )
})

test('an owner reaches ordinary audiences of the selected team, and none of a sibling team', async () => {
  assert.equal(await check(ownerId, 'channel', privateChannelId, ['owner']), null)
  assert.equal(await check(ownerId, 'project', foreignProjectId, ['owner']), null)
  assert.equal(await check(ownerId, 'project', siblingTeamProjectId, ['owner']), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(ownerId, 'team', foreignTeamId, ['owner']), 'AUDIENCE_FORBIDDEN')
})

test('Clients-owned rooms are not arbitrary channel-memory audiences, even for an owner', async () => {
  for (const channelId of [clientsChannelId, legacyClientsChannelId]) {
    assert.equal(await check(memberId, 'channel', channelId), 'AUDIENCE_FORBIDDEN')
    assert.equal(await check(ownerId, 'channel', channelId, ['owner']), 'AUDIENCE_FORBIDDEN')
  }
})
