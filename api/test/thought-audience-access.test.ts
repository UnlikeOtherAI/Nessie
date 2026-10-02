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

// Every audience below is in the member's selected team except the foreign
// ones, which belong to a sibling team of the same organisation.
const actorCtx = (actorId: string, roles: string[] = []): AuthorizedActionContext =>
  ({
    actor: { actorType: 'user', actorId, roles },
    tenant: { organizationId, teamId: memberTeamId },
  }) as unknown as AuthorizedActionContext

const channels = [
  { id: memberChannelId, organizationId, teamId: memberTeamId, visibility: 'private', members: [memberId] },
  { id: privateChannelId, organizationId, teamId: memberTeamId, visibility: 'private', members: [strangerId] },
  { id: publicChannelId, organizationId, teamId: memberTeamId, visibility: 'public', members: [] },
  { id: siblingTeamChannelId, organizationId, teamId: foreignTeamId, visibility: 'public', members: [memberId] },
]
const teamMembers = [{ teamId: memberTeamId, userId: memberId }, { teamId: foreignTeamId, userId: memberId }]
const projects = [
  { id: memberProjectId, organizationId, teamId: memberTeamId, members: [memberId] },
  { id: foreignProjectId, organizationId, teamId: memberTeamId, members: [] as string[] },
  { id: siblingTeamProjectId, organizationId, teamId: foreignTeamId, members: [memberId] },
]

/** The team the predicate asked for: the first arm of `projectInTeamWhere`. */
const selectedTeamOf = (where: Prisma.ProjectWhereInput): string | undefined =>
  (where.OR?.[0] as { teamId?: string } | undefined)?.teamId

const prisma = {
  channel: {
    count: async ({ where }: { where: Prisma.ChannelWhereInput }) => {
      const channel = channels.find((entry) => entry.id === where.id)
      if (!channel || channel.organizationId !== where.organizationId) return 0
      const team = where.project as { is: Prisma.ProjectWhereInput } | undefined
      if (!team || channel.teamId !== selectedTeamOf(team.is)) return 0
      // An owner's read carries no visibility arm: every channel of the team.
      if (!where.OR) return 1
      const alternatives = where.OR as Array<Record<string, unknown>>
      const ok = alternatives.some((alternative) => {
        if ('visibility' in alternative) return channel.visibility === 'public'
        const wanted = (
          alternative.members as { some?: { userId?: string } } | undefined
        )?.some?.userId
        return wanted !== undefined && channel.members.includes(wanted)
      })
      return ok ? 1 : 0
    },
  },
  teamMember: {
    count: async ({ where }: { where: Prisma.TeamMemberWhereInput }) =>
      teamMembers.filter(
        (entry) => entry.teamId === where.teamId && entry.userId === where.userId,
      ).length,
  },
  project: {
    count: async ({ where }: { where: Prisma.ProjectWhereInput }) => {
      const project = projects.find((entry) => entry.id === where.id)
      const team = (where.AND as Prisma.ProjectWhereInput[] | undefined)?.[0]
      if (!project || project.organizationId !== where.organizationId || !team) return 0
      if (project.teamId !== selectedTeamOf(team)) return 0
      const wanted = (where.members as { some?: { userId?: string } } | undefined)?.some?.userId
      return wanted === undefined || project.members.includes(wanted) ? 1 : 0
    },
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
  assert.equal(await check(ownerId, 'channel', siblingTeamChannelId, ['owner']), 'AUDIENCE_FORBIDDEN')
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

test('an owner is not blocked from any audience in their selected team, and reaches none of a sibling team', async () => {
  assert.equal(await check(ownerId, 'channel', privateChannelId, ['owner']), null)
  assert.equal(await check(ownerId, 'project', foreignProjectId, ['owner']), null)
  assert.equal(await check(ownerId, 'project', siblingTeamProjectId, ['owner']), 'AUDIENCE_FORBIDDEN')
  assert.equal(await check(ownerId, 'team', foreignTeamId, ['owner']), 'AUDIENCE_FORBIDDEN')
})
