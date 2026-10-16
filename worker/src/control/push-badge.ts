import { Prisma } from '@prisma/client'
import type { PrismaClient } from '@prisma/client'
import {
  channelInTeamWhere,
  listUserAlertTeamProductScopes,
  visibleUserAlertWhere,
  type UserAlertCurrentAuthority,
} from '@nessie/db'
import {
  resolveLiveEntitlementDecision,
  UoaEntitlementAuthorizationError,
  type LiveEntitlementDecision,
  type ResolveLiveEntitlementsInput,
} from '@nessie/runtime'
import { messageReadStateJoins, unreadMessagePredicate } from '@nessie/team-admin'

export type PushBadgePrisma = Pick<PrismaClient,
  '$queryRaw' | 'channel' | 'organization' | 'organizationMember' | 'productAccountLink' | 'project'
  | 'taskSet' | 'team' | 'teamMember' | 'thread' | 'userAlert'>

type PushBadgeInput = { organizationId: string; userId: string }
type PushBadgeAudience = {
  currentAuthority?: UserAlertCurrentAuthority
  localTeamIds: string[]
  teamProductScopes: Awaited<ReturnType<typeof listUserAlertTeamProductScopes>>
}
type EntitlementReader = (
  prisma: PushBadgePrisma,
  input: ResolveLiveEntitlementsInput,
) => Promise<LiveEntitlementDecision>

type UnreadMessageRow = { unread_count: bigint | number }

const currentBadgeAudience = async (
  prisma: PushBadgePrisma,
  input: PushBadgeInput,
  readEntitlements: EntitlementReader = resolveLiveEntitlementDecision,
): Promise<PushBadgeAudience | null> => {
  const decision = await readEntitlements(prisma, {
    allowStoredIdentity: true,
    organizationId: input.organizationId,
    userId: input.userId,
  })
  if (decision.status === 'unavailable') throw new UoaEntitlementAuthorizationError('unavailable')
  if (decision.status === 'denied') return null

  let localTeamIds: string[]
  let currentAuthority: UserAlertCurrentAuthority | undefined
  if (decision.entitlements.kind === 'uoa') {
    const organization = await prisma.organization.findUnique({
      where: { id: input.organizationId },
      select: { externalOrgId: true },
    })
    const externalOrgId = organization?.externalOrgId
    if (!externalOrgId) return null
    const teams = await prisma.team.findMany({
      where: {
        id: { in: [...decision.entitlements.teamIds] },
        project: { organizationId: input.organizationId },
      },
      select: { externalOrgId: true, externalTeamId: true, id: true },
    })
    const uniqueTeams = new Map<string, { externalTeamId: string; id: string }>()
    const ambiguousExternalIds = new Set<string>()
    for (const team of teams) {
      if (team.externalOrgId !== externalOrgId || !team.externalTeamId) continue
      if (uniqueTeams.has(team.externalTeamId)) {
        if (team.externalTeamId) ambiguousExternalIds.add(team.externalTeamId)
      } else {
        uniqueTeams.set(team.externalTeamId, {
          externalTeamId: team.externalTeamId,
          id: team.id,
        })
      }
    }
    for (const externalTeamId of ambiguousExternalIds) uniqueTeams.delete(externalTeamId)
    const currentTeams = [...uniqueTeams.values()]
    localTeamIds = currentTeams.map(({ id }) => id)
    const teamProductScopes = await listUserAlertTeamProductScopes(
      prisma, input.organizationId, localTeamIds,
    )
    currentAuthority = {
      kind: 'uoa',
      localTeamIds,
      organizationId: input.organizationId,
      organizationRole: decision.entitlements.organizationRole,
      selectedExternalTeamId: null,
      selectedTeamId: null,
      externalTeamIds: currentTeams.map(({ externalTeamId }) => externalTeamId),
      userId: input.userId,
      teamProductScopes,
    }
    return { currentAuthority, localTeamIds, teamProductScopes }
  }

  const memberships = await prisma.teamMember.findMany({
    where: {
      userId: input.userId,
      team: {
        externalOrgId: null,
        externalTeamId: null,
        project: { organizationId: input.organizationId, organization: { externalOrgId: null } },
      },
    },
    select: { teamId: true },
  })
  localTeamIds = [...new Set(memberships.map(({ teamId }) => teamId))]
  const teamProductScopes = await listUserAlertTeamProductScopes(
    prisma, input.organizationId, localTeamIds,
  )
  return { localTeamIds, teamProductScopes }
}

const unreadMessageCount = async (
  prisma: PushBadgePrisma,
  input: PushBadgeInput & { localTeamIds: readonly string[] },
): Promise<number> => {
  if (input.localTeamIds.length === 0) return 0
  const channels = await prisma.channel.findMany({
    where: {
      archivedAt: null,
      organizationId: input.organizationId,
      OR: input.localTeamIds.map(channelInTeamWhere),
    },
    select: { id: true },
  })
  if (channels.length === 0) return 0
  const channelIds = Prisma.join(channels.map(({ id }) => Prisma.sql`${id}::uuid`))
  const rows = await prisma.$queryRaw<UnreadMessageRow[]>(Prisma.sql`
    SELECT COUNT(m.id) AS unread_count
    FROM "messages" m
    JOIN "threads" t ON t.id = m.thread_id
    JOIN "channels" c ON c.id = t.channel_id
    LEFT JOIN "channel_members" cm
      ON cm.channel_id = c.id
      AND cm.user_id = ${input.userId}::uuid
    ${messageReadStateJoins(input.userId)}
    WHERE c.organization_id = ${input.organizationId}::uuid
      AND c.archived_at IS NULL
      AND t.channel_id IN (${channelIds})
      AND (c.visibility = 'public' OR cm.id IS NOT NULL)
      AND ${unreadMessagePredicate(input.userId)}
  `)
  const count = rows[0]?.unread_count ?? 0
  return typeof count === 'bigint' ? Number(count) : count
}

export const loadPushBadgeCount = async (
  prisma: PushBadgePrisma,
  input: PushBadgeInput,
  readEntitlements?: EntitlementReader,
): Promise<number> => {
  const audience = await currentBadgeAudience(prisma, input, readEntitlements)
  if (!audience) return 0
  if (audience.localTeamIds.length === 0) return 0
  const alertAudience = audience.currentAuthority
    ? visibleUserAlertWhere({
      ...input,
      currentAuthority: audience.currentAuthority,
      teamProductScopes: audience.teamProductScopes,
    })
    : {
      OR: audience.localTeamIds.map((teamId) => visibleUserAlertWhere({
        ...input,
        teamId,
        teamProductScopes: audience.teamProductScopes,
      })),
    }
  const [messages, attention] = await Promise.all([
    unreadMessageCount(prisma, { ...input, localTeamIds: audience.localTeamIds }),
    prisma.userAlert.count({
      where: {
        ...alertAudience,
        kind: { in: ['task_assigned', 'knowledge_published'] },
        readAt: null,
      },
    }),
  ])
  return Math.max(0, Math.floor(messages + attention))
}
